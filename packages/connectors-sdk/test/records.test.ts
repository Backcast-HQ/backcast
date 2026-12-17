import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  ContractViolationError,
  defineConnector,
  defineStream,
  incrementalDue,
  planIncremental,
  runSync,
  type ConnectorDefinition,
  type StreamDefinition,
  type StreamState,
} from "../src/index.ts";
import { fakeAdsConnector, MemoryDestination, testContext } from "../src/testing/index.ts";

const sale = z.object({
  date: z.string(),
  saleId: z.string(),
  orderId: z.string(),
  happenedAt: z.string(),
  amount: z.string(),
});
type Sale = z.infer<typeof sale>;

const salesStream = (read: () => Sale[]): StreamDefinition =>
  defineStream({
    name: "sales",
    grain: "record",
    timeZone: "account",
    timestampColumn: "happenedAt",
    restateBy: "orderId",
    restatementWindowDays: 30,
    rowSchema: sale,
    key: ["saleId"],
    read: async () => ({ rows: read(), cursor: null }),
  });
const connectorWith = (streams: StreamDefinition[]) =>
  ({ ...fakeAdsConnector, streams }) as ConnectorDefinition;
const ctx = () => testContext({ config: {}, credentials: {}, http: async () => new Response() });
const sync = (
  stream: StreamDefinition,
  dest: MemoryDestination,
  state: StreamState | null = null,
  mode: "incremental" | "backfill" = "incremental",
) =>
  runSync(connectorWith([stream]), stream.name, ctx(), dest, {
    today: "2026-12-10",
    mode,
    state,
    now: () => "2026-12-10T12:00:00Z",
    sleep: async () => {},
  });

const line = (saleId: string, orderId: string, date: string, amount: string): Sale => ({
  date,
  saleId,
  orderId,
  happenedAt: `${date}T15:00:00Z`,
  amount,
});

describe("restatement by group", () => {
  it("replaces a whole order, including sale lines from before the window", async () => {
    const dest = new MemoryDestination();
    let reads: Sale[] = [
      line("s1", "o1", "2026-06-01", "100"),
      line("s2", "o2", "2026-12-01", "50"),
    ];
    const stream = salesStream(() => reads);
    // The first read is a backfill-like load: o1's sale is six months old.
    await sync(stream, dest);
    // A return on o1 today: the read returns every line of o1, old and new. o2 is untouched.
    reads = [line("s1", "o1", "2026-06-01", "100"), line("s3", "o1", "2026-12-10", "-40")];
    const result = await sync(stream, dest);
    expect(result.error).toBeUndefined();
    const rows = dest.rows("conn_test", "sales") as unknown as Sale[];
    expect(rows.map((r) => r.saleId).sort()).toEqual(["s1", "s2", "s3"]);
  });

  it("accepts a group's later lines in a backfill and in a lagged window", async () => {
    const refunded = [
      line("s1", "o1", "2026-06-10", "100"),
      line("s2", "o1", "2026-12-10", "-100"),
    ];
    // The backfill's oldest window ends months before the refund.
    const backfill = await sync(
      salesStream(() => refunded),
      new MemoryDestination(),
      null,
      "backfill",
    );
    expect(backfill.error).toBeUndefined();
    const lagged = { ...salesStream(() => refunded), reportingLagDays: 1 };
    expect((await sync(lagged, new MemoryDestination())).error).toBeUndefined();
  });

  it("requires date to be the timestamp's day in the stream's zone", async () => {
    const late = { ...line("s1", "o1", "2026-12-09", "1"), happenedAt: "2026-12-10T03:00:00Z" };
    const run = (zone: string) =>
      runSync(
        connectorWith([salesStream(() => [late])]),
        "sales",
        testContext({
          config: {},
          credentials: {},
          http: async () => new Response(),
          accountTimeZone: zone,
        }),
        new MemoryDestination(),
        { today: "2026-12-10", mode: "incremental", state: null, sleep: async () => {} },
      );
    expect((await run("America/Los_Angeles")).error).toBeUndefined();
    expect(String((await run("UTC")).error)).toMatch(/happened on 2026-12-10 in UTC/);
  });

  it("deletes nothing on an empty read", async () => {
    const dest = new MemoryDestination();
    let reads = [line("s1", "o1", "2026-12-01", "100")];
    const stream = salesStream(() => reads);
    await sync(stream, dest);
    reads = [];
    const result = await sync(stream, dest);
    expect(result.windows[0]?.held).toBeUndefined();
    expect(dest.rows("conn_test", "sales")).toHaveLength(1);
  });

  it("rejects rows with no group or a bad timestamp, and rows after the window", async () => {
    const dest = new MemoryDestination();
    const bad = (row: Partial<Sale>) =>
      sync(
        salesStream(() => [{ ...line("s1", "o1", "2026-12-01", "1"), ...row }]),
        dest,
      );
    expect(String((await bad({ orderId: "" })).error)).toMatch(/no orderId/);
    expect(String((await bad({ happenedAt: "yesterday" })).error)).toMatch(/ISO instant/);
    expect((await bad({ date: "2026-12-11" })).error).toBeInstanceOf(ContractViolationError);
  });

  it("requires a timestamp on record streams and restateBy only on them", () => {
    const def = (over: Record<string, unknown>, drop?: "timestampColumn") => {
      const stream: Record<string, unknown> = { ...salesStream(() => []), ...over };
      if (drop === "timestampColumn") delete stream.timestampColumn;
      return defineConnector(connectorWith([stream as unknown as StreamDefinition]));
    };
    expect(() => def({})).not.toThrow();
    expect(() => def({}, "timestampColumn")).toThrow(/needs timestampColumn/);
    expect(() => def({ grain: "day" }, "timestampColumn")).toThrow(
      /only a record stream can restate/,
    );
    expect(() => def({ restateBy: "order_id" })).toThrow(/no column order_id/);
    expect(() => def({ timestampColumn: "at" })).toThrow(/no column at/);
  });

  it("takes liveIds only on a stream that restates by group, at most once a day", () => {
    const def = (over: Record<string, unknown>) =>
      defineConnector(
        connectorWith([{ ...salesStream(() => []), ...over } as unknown as StreamDefinition]),
      );
    const list = async function* () {
      yield "o1";
    };
    expect(() => def({ liveIds: { everyHours: 168, list } })).not.toThrow();
    expect(() => def({ liveIds: { everyHours: 23, list } })).toThrow();
    expect(() => def({ liveIds: { everyHours: 168 } })).toThrow();
    expect(() => def({ restateBy: undefined, liveIds: { everyHours: 168, list } })).toThrow(
      /needs restateBy/,
    );
  });
});

describe("quick window", () => {
  const meta = {
    restatementWindowDays: 28,
    reportingLagDays: 0,
    backfillDays: 365,
    quickWindowDays: 3,
  };
  const at = (lastFullAt: string | null) => ({ lastFullAt });

  it("reads the full window first, then the quick one until a day has passed", () => {
    const now = "2026-12-10T12:00:00Z";
    expect(planIncremental(meta, "2026-12-10", null, now)).toEqual({
      window: { from: "2026-11-13", to: "2026-12-10" },
      full: true,
    });
    expect(planIncremental(meta, "2026-12-10", at("2026-12-10T02:00:00Z"), now)).toEqual({
      window: { from: "2026-12-08", to: "2026-12-10" },
      full: false,
    });
    expect(planIncremental(meta, "2026-12-10", at("2026-12-09T11:00:00Z"), now).full).toBe(true);
    // A full pass stamped in the future (clock skew) doesn't suppress full passes.
    expect(planIncremental(meta, "2026-12-10", at("2027-01-01T00:00:00Z"), now).full).toBe(true);
  });

  it("never shortens a stream without a quick window", () => {
    const { quickWindowDays: _quick, ...plain } = meta;
    expect(
      planIncremental(plain, "2026-12-10", at("2026-12-10T11:00:00Z"), "2026-12-10T12:00:00Z"),
    ).toMatchObject({ full: true });
  });

  it("records the full pass in the state, and keeps it through quick passes", async () => {
    const dest = new MemoryDestination();
    const stream = {
      ...defineStream({
        name: "insights",
        grain: "day",
        timeZone: "utc",
        restatementWindowDays: 28,
        quickWindowDays: 3,
        rowSchema: z.object({ date: z.string(), id: z.string() }),
        key: ["id"],
        read: async (_c, { window }) => ({ rows: [{ date: window.to, id: "a" }], cursor: null }),
      }),
    } as StreamDefinition;
    const run = (state: StreamState | null, now: string) =>
      runSync(connectorWith([stream]), "insights", ctx(), dest, {
        today: "2026-12-10",
        mode: "incremental",
        state,
        now: () => now,
        sleep: async () => {},
      });
    const first = await run(null, "2026-12-10T01:00:00Z");
    expect(first.state.lastFullAt).toBe("2026-12-10T01:00:00Z");
    const second = await run(first.state, "2026-12-10T05:00:00Z");
    expect(second.windows[0]?.window.from).toBe("2026-12-08");
    expect(second.state.lastFullAt).toBe("2026-12-10T01:00:00Z");
  });

  it("rejects a quick window no shorter than the full one", () => {
    const def = (quickWindowDays: number) =>
      defineConnector(
        connectorWith([
          {
            ...defineStream({
              name: "insights",
              grain: "day",
              timeZone: "utc",
              restatementWindowDays: 28,
              rowSchema: z.object({ date: z.string(), id: z.string() }),
              key: ["id"],
              read: async () => ({ rows: [], cursor: null }),
            }),
            quickWindowDays,
          } as StreamDefinition,
        ]),
      );
    expect(() => def(3)).not.toThrow();
    expect(() => def(28)).toThrow(/shorter/);
  });
});

describe("every few hours", () => {
  const stream = (over: Partial<StreamDefinition> = {}) =>
    ({
      ...defineStream({
        name: "ad_groups",
        grain: "day",
        timeZone: "utc",
        restatementWindowDays: 28,
        rowSchema: z.object({ date: z.string(), id: z.string() }),
        key: ["id"],
        read: async (_c, { window }) => ({ rows: [{ date: window.to, id: "a" }], cursor: null }),
      }),
      everyHours: 6,
      ...over,
    }) as StreamDefinition;

  it("is due on its first run, then again only once its hours have passed", () => {
    const now = "2026-12-10T12:00:00Z";
    const at = (lastFullAt: string, status: StreamState["status"] = "ok") => ({
      lastFullAt,
      status,
    });
    expect(incrementalDue({ everyHours: 6 }, null, now)).toBe(true);
    expect(incrementalDue({ everyHours: 6 }, at("2026-12-10T07:00:00Z"), now)).toBe(false);
    expect(incrementalDue({ everyHours: 6 }, at("2026-12-10T06:00:00Z"), now)).toBe(true);
    // Up to half an hour early is due, so an hourly schedule doesn't slip an hour each cycle.
    expect(incrementalDue({ everyHours: 6 }, at("2026-12-10T06:25:00Z"), now)).toBe(true);
    expect(incrementalDue({ everyHours: 6 }, at("2026-12-10T06:35:00Z"), now)).toBe(false);
    // A stream that isn't ok (a failed backfill chunk) is retried at once.
    expect(incrementalDue({ everyHours: 6 }, at("2026-12-10T11:00:00Z", "failing"), now)).toBe(
      true,
    );
    // Stamped in the future (clock skew): never held back.
    expect(incrementalDue({ everyHours: 6 }, at("2027-01-01T00:00:00Z"), now)).toBe(true);
    // Without everyHours, every sync is due.
    expect(incrementalDue({}, at("2026-12-10T11:59:00Z"), now)).toBe(true);
  });

  it("skips an incremental run that isn't due, without counting it a failure", async () => {
    const dest = new MemoryDestination();
    const reads: string[] = [];
    const s = stream({
      read: async (_c, { window }) => {
        reads.push(window.from);
        return { rows: [{ date: window.to, id: "a" }], cursor: null };
      },
    });
    const run = (state: StreamState | null, now: string, mode: "incremental" | "backfill") =>
      runSync(connectorWith([s]), "ad_groups", ctx(), dest, {
        today: "2026-12-10",
        mode,
        state,
        now: () => now,
        sleep: async () => {},
      });
    const first = await run(null, "2026-12-10T01:00:00Z", "incremental");
    expect(first.state.lastFullAt).toBe("2026-12-10T01:00:00Z");
    const skipped = await run(first.state, "2026-12-10T05:00:00Z", "incremental");
    expect(skipped.windows).toEqual([]);
    // Only its last success moves, so the dispatcher doesn't take the connection for overdue.
    expect(skipped.state).toEqual({ ...first.state, lastSuccessAt: "2026-12-10T05:00:00Z" });
    // A backfill chunk still runs while incremental waits.
    const backfill = await run(first.state, "2026-12-10T05:00:00Z", "backfill");
    expect(backfill.windows.length).toBeGreaterThan(0);
    const due = await run(backfill.state, "2026-12-10T07:00:00Z", "incremental");
    expect(due.windows).toHaveLength(1);
    expect(due.state.lastFullAt).toBe("2026-12-10T07:00:00Z");
    expect(reads.length).toBe(2 + backfill.windows.length);
  });

  it("rejects everyHours with a quick window", () => {
    expect(() => defineConnector(connectorWith([stream()]))).not.toThrow();
    expect(() => defineConnector(connectorWith([stream({ quickWindowDays: 3 })]))).toThrow(
      /quickWindowDays/,
    );
  });
});
