// The daily sweep asks for rows older than the keeping time, and only logs when it deleted some.
import { describe, expect, it } from "vitest";
import { sweepQueryLogs } from "../src/query-logs.ts";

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
