// The daily sweep asks for rows older than the keeping time, and only logs when it deleted some.
import { describe, expect, it } from "vitest";
import { startQueryLogSweep, sweepQueryLogs, sweepSyncRuns } from "../src/query-logs.ts";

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

describe("the daily sweep", () => {
  it("sweeps sync runs even when the query logs fail, and then fails", async () => {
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
    await startQueryLogSweep({
      boss: boss as never,
      system: {
        sweepQueryLogs: () => Promise.reject(new Error("query logs down")),
        sweepSyncRuns: () => {
          syncRuns++;
          return Promise.resolve(0);
        },
      },
      log: { info: () => undefined },
    });
    await expect(handler?.()).rejects.toThrow("query logs down");
    expect(syncRuns).toBe(1);
  });
});
