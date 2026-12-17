// The daily sweep asks for rows older than the keeping time, and only logs when it deleted some.
import { describe, expect, it } from "vitest";
import {
  startQueryLogSweep,
  sweepAiDrafts,
  sweepQueryLogs,
  sweepSyncRuns,
} from "../src/query-logs.ts";

describe("sweepQueryLogs", () => {
  it("deletes what's older than 30 days", async () => {
    const asked: Date[] = [];
    const logged: unknown[] = [];
    const swept = await sweepQueryLogs({
      system: {
        sweepQueryLogs: (before) => {
          asked.push(before);
          return Promise.resolve(3);
        },
      },
      log: { info: (msg, fields) => logged.push([msg, fields]) },
      now: () => new Date("2026-12-31T03:17:00Z"),
    });
    expect(swept).toBe(3);
    expect(asked).toEqual([new Date("2026-12-01T03:17:00Z")]);
    expect(logged).toEqual([["query logs swept", { swept: 3 }]]);
  });
});

describe("sweepSyncRuns", () => {
  it("deletes runs that ended over 35 days ago", async () => {
    const asked: Date[] = [];
    const logged: unknown[] = [];
    const swept = await sweepSyncRuns({
      system: {
        sweepSyncRuns: (before) => {
          asked.push(before);
          return Promise.resolve(2);
        },
      },
      log: { info: (msg, fields) => logged.push([msg, fields]) },
      now: () => new Date("2026-12-31T03:17:00Z"),
    });
    expect(swept).toBe(2);
    expect(asked).toEqual([new Date("2026-11-26T03:17:00Z")]);
    expect(logged).toEqual([["sync runs swept", { swept: 2 }]]);
  });
});

describe("sweepAiDrafts", () => {
  it("passes the time and logs only when it changed something", async () => {
    const asked: Date[] = [];
    const logged: unknown[] = [];
    const now = new Date("2026-12-31T03:17:00Z");
    let counts = { expired: 2, deleted: 1 };
    const deps = {
      system: {
        sweepAiDrafts: (at: Date) => {
          asked.push(at);
          return Promise.resolve(counts);
        },
      },
      log: { info: (msg: string, fields?: Record<string, unknown>) => logged.push([msg, fields]) },
      now: () => now,
    };
    expect(await sweepAiDrafts(deps)).toEqual({ expired: 2, deleted: 1 });
    counts = { expired: 0, deleted: 0 };
    await sweepAiDrafts(deps);
    expect(asked).toEqual([now, now]);
    expect(logged).toEqual([["ai drafts swept", { expired: 2, deleted: 1 }]]);
  });
});

describe("the daily sweep", () => {
  it("sweeps sync runs and drafts even when the query logs fail, and then fails", async () => {
    let handler: (() => Promise<void>) | undefined;
    const boss = {
      createQueue: () => Promise.resolve(),
      work: (_name: string, _opts: unknown, fn: (jobs: { data: unknown }[]) => Promise<void>) => {
        handler = () => fn([{ data: {} }]);
        return Promise.resolve("w");
      },
      schedule: () => Promise.resolve(),
    };
    let syncRuns = 0;
    let drafts = 0;
    await startQueryLogSweep({
      boss: boss as never,
      system: {
        sweepQueryLogs: () => Promise.reject(new Error("query logs down")),
        sweepSyncRuns: () => {
          syncRuns++;
          return Promise.resolve(0);
        },
        sweepAiDrafts: () => {
          drafts++;
          return Promise.resolve({ expired: 0, deleted: 0 });
        },
      },
      log: { info: () => undefined },
    });
    await expect(handler?.()).rejects.toThrow("query logs down");
    expect(syncRuns).toBe(1);
    expect(drafts).toBe(1);
  });
});
