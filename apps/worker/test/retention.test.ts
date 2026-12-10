// The daily retention job (ADR 0025): nothing when unset; otherwise each expired month dropped
// under the lock and logged, a busy table tried again, and one failure never stopping the rest.
import type { ExpiredPartition, RetentionCutoffs } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  DROP_RETRY_MS,
  RETENTION_LOCK_WAIT_MS,
  RETENTION_POLL_MS,
  runRetention,
  type RetentionDeps,
} from "../src/retention.ts";

const NOW = new Date("2026-12-10T03:41:00Z");

const expired = (partition: string, from: string, to: string): ExpiredPartition => ({
  partition,
  parent: partition.replace(/_p\d{6}$/, ""),
  from,
  to,
  rowEstimate: 10,
  cutoff: "2025-12-01",
});

function harness(
  settings: RetentionDeps["settings"],
  found: ExpiredPartition[],
  drop: (partition: string, attempt: number) => Promise<void>,
  /** How many tries for the lock find a sync holding it, before it's free. */
  syncsHold = 0,
) {
  const calls: string[] = [];
  const asked: RetentionCutoffs[] = [];
  const logged: [string, Record<string, unknown> | undefined][] = [];
  const slept: number[] = [];
  const tries = new Map<string, number>();
  const deps: RetentionDeps = {
    settings,
    now: () => NOW,
    sleep: async (ms) => void slept.push(ms),
    lock: {
      tryRun: async <T>(fn: () => Promise<T>) => {
        if (syncsHold > 0) {
          syncsHold--;
          calls.push("busy");
          return { ran: false as const };
        }
        calls.push("lock");
        try {
          return { ran: true as const, value: await fn() };
        } finally {
          calls.push("unlock");
        }
      },
    },
    system: {
      expiredPartitions: async (cutoffs) => {
        asked.push(cutoffs);
        return found;
      },
      dropExpiredPartition: async (partition, cutoff) => {
        const attempt = (tries.get(partition) ?? 0) + 1;
        tries.set(partition, attempt);
        calls.push(`drop ${partition} ${cutoff}`);
        await drop(partition, attempt);
        const p = found.find((f) => f.partition === partition);
        return { parent: p?.parent ?? "", from: p?.from ?? "", to: p?.to ?? "", rowEstimate: 10 };
      },
    },
    log: {
      info: (msg, fields) => void logged.push([msg, fields]),
      error: (msg, fields) => void logged.push([msg, fields]),
    },
  };
  return { deps, calls, asked, logged, slept };
}

describe("runRetention", () => {
  it("does nothing, and takes no lock, when neither setting is set", async () => {
    const h = harness({ rawMonths: null, whMonths: null }, [], async () => {});
    expect(await runRetention(h.deps)).toEqual({ dropped: 0, failed: 0 });
    expect(h.calls).toEqual([]);
  });

  it("drops each expired month under the lock and logs its parent, range and rows", async () => {
    const found = [
      expired("raw.records_p202410", "2024-10-01", "2024-11-01"),
      expired("wh.ad_campaign_daily_p202410", "2024-10-01", "2024-11-01"),
    ];
    const h = harness({ rawMonths: 13, whMonths: 25 }, found, async () => {});
    expect(await runRetention(h.deps)).toEqual({ dropped: 2, failed: 0 });
    expect(h.asked).toEqual([{ raw: "2025-12-01", wh: "2024-12-01" }]);
    expect(h.calls).toEqual([
      "lock",
      "drop raw.records_p202410 2025-12-01",
      "drop wh.ad_campaign_daily_p202410 2025-12-01",
      "unlock",
    ]);
    expect(h.logged[0]).toEqual([
      "warehouse month dropped by retention",
      {
        partition: "raw.records_p202410",
        parent: "raw.records",
        from: "2024-10-01",
        to: "2024-11-01",
        rowEstimate: 10,
      },
    ]);
  });

  it("sets a busy table aside, lets go of the lock while it waits, and tries again", async () => {
    const found = [
      expired("raw.records_p202409", "2024-09-01", "2024-10-01"),
      expired("raw.records_p202410", "2024-10-01", "2024-11-01"),
      expired("wh.ad_campaign_daily_p202410", "2024-10-01", "2024-11-01"),
    ];
    const busy = Object.assign(new Error("canceling statement due to lock timeout"), {
      code: "55P03",
    });
    let rawTries = 0;
    const h = harness({ rawMonths: 13, whMonths: 25 }, found, async (partition) => {
      // raw.records is busy for its first two tries; the wh table is free.
      if (partition.startsWith("raw.records") && ++rawTries <= 2) throw busy;
    });
    expect(await runRetention(h.deps)).toEqual({ dropped: 3, failed: 0 });
    expect(h.calls).toEqual([
      "lock",
      // October's raw month is set aside untried: the same read blocks it.
      "drop raw.records_p202409 2025-12-01",
      "drop wh.ad_campaign_daily_p202410 2025-12-01",
      "unlock",
      "lock",
      "drop raw.records_p202409 2025-12-01",
      "unlock",
      "lock",
      "drop raw.records_p202409 2025-12-01",
      "drop raw.records_p202410 2025-12-01",
      "unlock",
    ]);
    // It waits between rounds, never while holding the lock, and lists the months only once.
    expect(h.slept).toEqual(DROP_RETRY_MS.slice(0, 2));
    expect(h.asked).toHaveLength(1);
  });

  it("gives up on a table a read holds through every round, and says so", async () => {
    const found = [expired("raw.records_p202410", "2024-10-01", "2024-11-01")];
    const busy = Object.assign(new Error("canceling statement due to lock timeout"), {
      code: "55P03",
    });
    const h = harness({ rawMonths: 13, whMonths: null }, found, async () => {
      throw busy;
    });
    expect(await runRetention(h.deps)).toEqual({ dropped: 0, failed: 1 });
    expect(h.slept).toEqual(DROP_RETRY_MS);
    expect(h.calls.filter((c) => c === "lock")).toHaveLength(DROP_RETRY_MS.length + 1);
    expect(h.logged.map(([msg]) => msg)).toContain("could not drop a warehouse month");
    expect(h.calls.at(-1)).toBe("unlock");
  });

  it("never waits in line for the lock: tries again while syncs hold it", async () => {
    const found = [expired("raw.records_p202410", "2024-10-01", "2024-11-01")];
    const h = harness({ rawMonths: 13, whMonths: null }, found, async () => {}, 2);
    expect(await runRetention(h.deps)).toEqual({ dropped: 1, failed: 0 });
    expect(h.calls).toEqual([
      "busy",
      "busy",
      "lock",
      "drop raw.records_p202410 2025-12-01",
      "unlock",
    ]);
    expect(h.slept).toEqual([RETENTION_POLL_MS, RETENTION_POLL_MS]);
  });

  it("fails, for pg-boss to try later, when syncs hold the warehouse throughout", async () => {
    const found = [expired("raw.records_p202410", "2024-10-01", "2024-11-01")];
    const tries = RETENTION_LOCK_WAIT_MS / RETENTION_POLL_MS + 1;
    const h = harness({ rawMonths: 13, whMonths: null }, found, async () => {}, tries);
    await expect(runRetention(h.deps)).rejects.toThrow(/syncs held the warehouse/);
    expect(h.calls.every((c) => c === "busy")).toBe(true);
    expect(h.calls).toHaveLength(tries);
  });

  it("logs a refused month and goes on with the others, without retrying it", async () => {
    const found = [
      expired("wh.odd_p202401", "2024-01-01", "2024-02-01"),
      expired("wh.ad_campaign_daily_p202401", "2024-01-01", "2024-02-01"),
    ];
    const h = harness({ rawMonths: null, whMonths: 25 }, found, async (partition) => {
      if (partition.startsWith("wh.odd")) {
        throw Object.assign(new Error("not a monthly partition"), { code: "P0001" });
      }
    });
    expect(await runRetention(h.deps)).toEqual({ dropped: 1, failed: 1 });
    expect(h.slept).toEqual([]);
  });
});
