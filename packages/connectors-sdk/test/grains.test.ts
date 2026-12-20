import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  addDays,
  backfillWindows,
  ContractViolationError,
  decimalString,
  defineConnector,
  defineStream,
  incrementalWindow,
  MAX_WINDOW_DAYS,
  microsToDecimal,
  periodStart,
  runSync,
  type ConnectorDefinition,
  type StreamDefinition,
} from "../src/index.ts";
import {
  describeConnectorContract,
  fakeAdsConnector,
  fakeAdsServer,
  MemoryDestination,
  testContext,
} from "../src/testing/index.ts";

const windows = { restatementWindowDays: 28, reportingLagDays: 0, backfillDays: 365 };

describe("periodStart", () => {
  it("finds the Monday of the ISO week and the first of the month", () => {
    expect(periodStart("2026-12-07", "week")).toBe("2026-12-07"); // a Monday
    expect(periodStart("2026-12-13", "week")).toBe("2026-12-07"); // the Sunday after
    expect(periodStart("2027-01-01", "week")).toBe("2026-12-28");
    expect(periodStart("2026-12-31", "month")).toBe("2026-12-01");
    expect(periodStart("2026-12-31", "day")).toBe("2026-12-31");
  });
});

describe("windows for non-daily grains", () => {
  it("starts week and month windows on a period's first day", () => {
    expect(incrementalWindow({ ...windows, grain: "week" }, "2026-12-10")).toEqual({
      from: "2026-11-09",
      to: "2026-12-10",
    });
    expect(incrementalWindow({ ...windows, grain: "month" }, "2026-12-10")).toEqual({
      from: "2026-11-01",
      to: "2026-12-10",
    });
  });

  it("reads only the latest day of a snapshot, and never backfills it", () => {
    const snapshot = { ...windows, restatementWindowDays: 1, grain: "snapshot" as const };
    expect(incrementalWindow(snapshot, "2026-12-10")).toEqual({
      from: "2026-12-10",
      to: "2026-12-10",
    });
    expect(backfillWindows(snapshot, "2026-12-10", null)).toEqual([]);
  });

  it("backfills whole weeks with no gaps or overlaps", () => {
    const weekly = { ...windows, grain: "week" as const };
    let state: { backfilledFrom: string | null } = { backfilledFrom: null };
    const first = incrementalWindow(weekly, "2026-12-10");
    let expectedTo = addDays(first.from, -1);
    for (let run = 0; run < 8; run++) {
      for (const w of backfillWindows(weekly, "2026-12-10", state)) {
        expect(w.to).toBe(expectedTo);
        expect(periodStart(w.from, "week")).toBe(w.from);
        expectedTo = addDays(w.from, -1);
        state = { backfilledFrom: w.from };
      }
    }
    expect(state.backfilledFrom).toBe(periodStart(addDays("2026-12-10", -364), "week"));
  });
});

describe("exact decimals", () => {
  it("moves the point in micros instead of dividing a float", () => {
    expect(microsToDecimal("1234500000")).toBe("1234.5");
    expect(microsToDecimal("1")).toBe("0.000001");
    expect(microsToDecimal("0")).toBe("0");
    expect(microsToDecimal("-2500000")).toBe("-2.5");
    expect(microsToDecimal(9_007_199_254_740_993_000_000n)).toBe("9007199254740993");
    expect(() => microsToDecimal("12.5")).toThrow(/whole number/);
  });

  it("accepts decimal strings only", () => {
    expect(decimalString.safeParse("12.34").success).toBe(true);
    expect(decimalString.safeParse("-0.5").success).toBe(true);
    expect(decimalString.safeParse("1e3").success).toBe(false);
    expect(decimalString.safeParse("$5").success).toBe(false);
  });
});

const row = z.object({ date: z.string(), id: z.string(), value: z.unknown() });
const streamWith = (over: Partial<StreamDefinition>): StreamDefinition =>
  ({
    ...defineStream({
      name: "stream",
      grain: "day",
      timeZone: "utc",
      rowSchema: row,
      key: ["id"],
      read: async () => ({ rows: [], cursor: null }),
    }),
    ...over,
  }) as StreamDefinition;
const connectorWith = (streams: StreamDefinition[]) =>
  ({ ...fakeAdsConnector, streams }) as ConnectorDefinition;

describe("stream declarations", () => {
  it("allows a window of up to 20 years, for a stream that re-reads its whole history", () => {
    const span = (days: number) =>
      defineConnector(
        connectorWith([streamWith({ restatementWindowDays: days, backfillDays: days })]),
      );
    expect(MAX_WINDOW_DAYS).toBe(7305);
    expect(() => span(MAX_WINDOW_DAYS)).not.toThrow();
    expect(() => span(MAX_WINDOW_DAYS + 1)).toThrow();
    expect(
      incrementalWindow({ ...windows, restatementWindowDays: MAX_WINDOW_DAYS }, "2026-12-20"),
    ).toEqual({ from: "2006-12-21", to: "2026-12-20" });
  });

  it("accepts a fixed IANA time zone and rejects a made-up one", () => {
    const tz = (fixed: string) =>
      defineConnector(connectorWith([streamWith({ timeZone: { fixed } })]));
    expect(() => tz("America/Los_Angeles")).not.toThrow();
    expect(() => tz("Pacific/Nowhere")).toThrow(/IANA/);
    expect(() => tz("-08:00")).toThrow(/IANA/);
    expect(() => tz("america/los_angeles")).toThrow(/IANA/);
  });

  it("requires a re-cut's measures to be a subset of its base's", () => {
    const rowSchema = z.object({
      date: z.string(),
      id: z.string(),
      clicks: z.int(),
      impressions: z.int(),
      ctr: z.string(),
    });
    const base = streamWith({ name: "device", rowSchema, measures: ["clicks", "impressions"] });
    const ok = streamWith({
      name: "query",
      cutOf: "device",
      capped: true,
      rowSchema,
      measures: ["clicks"],
    });
    expect(() => defineConnector(connectorWith([base, ok]))).not.toThrow();

    const extra = streamWith({
      name: "query",
      cutOf: "device",
      rowSchema,
      measures: ["clicks", "ctr"],
    });
    expect(() => defineConnector(connectorWith([base, extra]))).toThrow(/measures device lacks/);
  });

  it("rejects a re-cut of a missing stream, of itself or of another re-cut", () => {
    const base = streamWith({ name: "a", measures: ["x"] });
    const missing = streamWith({ name: "b", cutOf: "nope", measures: ["x"] });
    const self = streamWith({ name: "b", cutOf: "b", measures: ["x"] });
    const cut = streamWith({ name: "b", cutOf: "a", measures: ["x"] });
    const chain = streamWith({ name: "c", cutOf: "b", measures: ["x"] });
    expect(() => defineConnector(connectorWith([base, missing]))).toThrow(/isn't another/);
    expect(() => defineConnector(connectorWith([base, self]))).toThrow(/isn't another/);
    expect(() => defineConnector(connectorWith([base, cut, chain]))).toThrow(/itself a re-cut/);
  });

  it("rejects a snapshot stream that claims to restate or lag", () => {
    const snap = (over: Partial<StreamDefinition>) =>
      defineConnector(connectorWith([streamWith({ grain: "snapshot", ...over })]));
    expect(() => snap({ restatementWindowDays: 1 })).not.toThrow();
    expect(() => snap({ restatementWindowDays: 7 })).toThrow(/reads today's value/);
    expect(() => snap({ restatementWindowDays: 1, reportingLagDays: 1 })).toThrow(
      /reads today's value/,
    );
  });

  it("checks measures against the row's columns and key", () => {
    const def = (measures: string[]) => defineConnector(connectorWith([streamWith({ measures })]));
    expect(() => def(["value"])).not.toThrow();
    expect(() => def(["valeu"])).toThrow(/has no column valeu/);
    expect(() => def(["id"])).toThrow(/both key and measure/);
  });
});

describe("row checks", () => {
  const run = (stream: StreamDefinition, rows: unknown[]) =>
    runSync(
      connectorWith([{ ...stream, read: async () => ({ rows: rows as never, cursor: null }) }]),
      stream.name,
      testContext({ config: {}, credentials: {}, http: async () => new Response() }),
      new MemoryDestination(),
      { today: "2026-12-10", mode: "incremental", state: null, sleep: async () => {} },
    );

  it("rejects a float anywhere in a row, and accepts integers", async () => {
    const r = await run(streamWith({}), [{ date: "2026-12-09", id: "a", value: 12.5 }]);
    expect(r.error).toBeInstanceOf(ContractViolationError);
    expect(String(r.error)).toMatch(/row.value is 12.5: use a decimal string/);
    const ok = await run(streamWith({}), [{ date: "2026-12-09", id: "a", value: 12 }]);
    expect(ok.error).toBeUndefined();
  });

  it("rejects floats nested in objects and arrays, and integers past 2^53", async () => {
    for (const value of [{ spend: 1.5 }, [1, 0.25], 2 ** 53 + 2]) {
      const r = await run(streamWith({}), [{ date: "2026-12-09", id: "a", value }]);
      expect(r.error).toBeInstanceOf(ContractViolationError);
    }
  });

  it("treats a backfill with nothing to read as success, not failure", async () => {
    const snap = streamWith({ grain: "snapshot", restatementWindowDays: 1 });
    const r = await runSync(
      connectorWith([snap]),
      snap.name,
      testContext({ config: {}, credentials: {}, http: async () => new Response() }),
      new MemoryDestination(),
      { today: "2026-12-10", mode: "backfill", state: null, sleep: async () => {} },
    );
    expect(r.state).toMatchObject({ status: "ok", consecutiveFailures: 0 });
    expect(r.windows).toEqual([]);
  });

  it("rejects a weekly row that isn't dated on a Monday", async () => {
    const weekly = streamWith({ grain: "week" });
    const r = await run(weekly, [{ date: "2026-12-09", id: "a", value: "1" }]);
    expect(String(r.error)).toMatch(/week row must be dated on its period's first day/);
    const ok = await run(weekly, [{ date: "2026-12-07", id: "a", value: "1" }]);
    expect(ok.error).toBeUndefined();
  });
});

// A snapshot stream must pass the same shared contract as any other.
describeConnectorContract(
  connectorWith([
    streamWith({
      name: "followers",
      grain: "snapshot",
      restatementWindowDays: 1,
      read: async (_c, { window }) => ({
        rows: [{ date: window.to, id: "page", value: 1200 }],
        cursor: null,
      }),
    }),
  ]),
  {
    today: "2026-12-10",
    context: () =>
      testContext({
        config: { accountId: "1234" },
        credentials: { apiToken: "test-token-123" },
        http: fakeAdsServer().handler,
      }),
  },
);
