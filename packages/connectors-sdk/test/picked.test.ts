import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  addDays,
  configReadBy,
  defineConnector,
  defineStream,
  PICKED_STREAM,
  pickedWindow,
  pickKey,
  pickStates,
  QuotaExhaustedError,
  runPickedSync,
  streamsToReset,
  type ConnectorDefinition,
  type FieldPick,
  type PickedField,
  type PickedReadRequest,
  type PickedRow,
  type StreamState,
} from "../src/index.ts";
import { MemoryPickedDestination, testContext } from "../src/testing/index.ts";

const today = "2026-12-15";
const now = () => "2026-12-15T12:00:00.000Z";
const noSleep = async () => {};

const formId: PickedField = {
  id: "customEvent:form_id",
  kind: "dimension",
  family: "event",
  label: "Form ID",
};
const device: PickedField = {
  id: "deviceCategory",
  kind: "dimension",
  family: "event",
  label: "Device",
};
const quote: PickedField = {
  id: "customEvent:quote_value",
  kind: "metric",
  family: "event",
  label: "Quote value",
  type: "count",
  aggregation: "sum",
};
const pick = (field: PickedField, extra: Partial<FieldPick> = {}): FieldPick => ({
  key: pickKey([field.id]),
  fields: [field],
  ...extra,
});

/** A connector with one event stream and a fields capability that answers every pick. */
function fakeFields(opts: { missing?: string[]; fail?: unknown } = {}) {
  const reads: PickedReadRequest[] = [];
  const stream = defineStream<unknown, unknown, { date: string; eventName: string }>({
    name: "events_daily",
    grain: "day",
    timeZone: "account",
    restatementWindowDays: 7,
    backfillDays: 90,
    rowSchema: z.object({ date: z.string(), eventName: z.string() }),
    key: ["eventName"],
    readsConfig: ["propertyId"],
    read: async () => ({ rows: [], cursor: null }),
  });
  const connector: ConnectorDefinition = defineConnector({
    id: "fake-fields",
    name: "Fake fields",
    sdkVersion: 1,
    api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com/docs" },
    configSchema: z.object({ propertyId: z.string() }),
    credentialsSchema: z.object({}),
    rateLimit: { concurrency: 1 },
    streams: [stream],
    check: async () => ({ ok: true }),
    fields: {
      families: [
        {
          id: "event",
          label: "Events",
          cutOf: "events_daily",
          baseDimensions: ["eventName"],
          standardMetrics: [{ id: "eventCount", type: "count", aggregation: "sum" }],
          rankBy: "eventCount",
        },
      ],
      catalog: async () => [],
      check: async () => ({ ok: true }),
      read: async (_ctx, request) => {
        reads.push(request);
        if (opts.fail) throw opts.fail;
        const rows: PickedRow[] = [];
        for (const unit of request.units) {
          if (unit.dimensions.some((d) => opts.missing?.includes(d))) continue;
          for (let d = request.window.from; d <= request.window.to; d = addDays(d, 1)) {
            for (const metric of unit.metrics) {
              rows.push({
                pick: unit.pick,
                date: d,
                period: "day",
                dims: Object.fromEntries(unit.dimensions.map((x) => [x, "v"])),
                metric: metric.id,
                value: "1",
              });
            }
          }
        }
        return { rows, ...(opts.missing ? { missing: opts.missing } : {}) };
      },
    },
  });
  return { connector, reads };
}

const ctx = () =>
  testContext({ config: { propertyId: "1" }, credentials: {}, http: async () => new Response() });

async function run(
  connector: ConnectorDefinition,
  dest: MemoryPickedDestination,
  picks: FieldPick[],
  state: StreamState | null,
  mode: "incremental" | "backfill",
  at = now,
) {
  return runPickedSync(connector, ctx(), dest, {
    today,
    mode,
    state,
    picks,
    now: at,
    sleep: noSleep,
  });
}

/** Runs incremental, then backfill until nothing is left. */
async function settle(
  connector: ConnectorDefinition,
  dest: MemoryPickedDestination,
  picks: FieldPick[],
  state: StreamState | null,
) {
  let result = await run(connector, dest, picks, state, "incremental");
  for (let i = 0; i < 20; i++) {
    const next = await run(connector, dest, picks, result.state, "backfill");
    if (next.windows.length === 0) return next;
    result = next;
  }
  throw new Error("backfill didn't finish");
}

describe("pickedWindow", () => {
  it("starts on the earlier of the week's Monday and the month's 1st", () => {
    expect(pickedWindow({ from: "2026-12-03", to: "2026-12-15" }).from).toBe("2026-11-30");
    expect(pickedWindow({ from: "2026-12-10", to: "2026-12-15" }).from).toBe("2026-12-01");
  });
});

describe("runPickedSync", () => {
  it("reads every pick's restatement window and keeps each pick's own state", async () => {
    const { connector, reads } = fakeFields();
    const dest = new MemoryPickedDestination();
    const result = await run(connector, dest, [pick(formId), pick(quote)], null, "incremental");
    expect(result.error).toBeUndefined();
    expect(reads).toHaveLength(1);
    expect(reads[0]?.window).toEqual({ from: "2026-12-01", to: "2026-12-15" });
    const states = pickStates(result.state);
    expect(Object.keys(states).sort()).toEqual([formId.id, quote.id].sort());
    expect(states[formId.id]).toEqual({ from: "2026-12-01", lastFullAt: now() });
    // A dimension lands with the family's metrics and the picked metric.
    const metrics = new Set(
      dest
        .rows("conn_test")
        .filter((r) => r.pick === formId.id)
        .map((r) => r.metric),
    );
    expect(metrics).toEqual(new Set(["eventCount", quote.id]));
  });

  it("backfills a new pick alone, leaving the others' rows and state untouched", async () => {
    const { connector, reads } = fakeFields();
    const dest = new MemoryPickedDestination();
    const first = await settle(connector, dest, [pick(formId)], null);
    const loaded = pickStates(first.state)[formId.id];
    expect(loaded?.from).toBe("2026-09-17"); // 90 days back
    const before = dest.rows("conn_test").length;

    reads.length = 0;
    dest.replaced.length = 0;
    const second = await settle(connector, dest, [pick(formId), pick(device)], first.state);
    // The incremental pass re-reads every due pick; every backfill read is the new pick's alone.
    const backfills = dest.replaced.slice(1);
    expect(backfills.length).toBeGreaterThan(0);
    expect(backfills.every((r) => r.picks.length === 1 && r.picks[0] === device.id)).toBe(true);
    expect(pickStates(second.state)[formId.id]?.from).toBe(loaded?.from);
    expect(pickStates(second.state)[device.id]?.from).toBe("2026-09-17");
    expect(dest.rows("conn_test").filter((r) => r.pick === formId.id)).toHaveLength(before);
  });

  it("shows a backfill due on the stream until every pick has its history", async () => {
    const { connector } = fakeFields();
    const dest = new MemoryPickedDestination();
    const first = await run(connector, dest, [pick(formId)], null, "incremental");
    expect(first.state.backfilledFrom).toBe("2026-12-01");
    const done = await settle(connector, dest, [pick(formId)], first.state);
    expect(done.state.backfilledFrom).toBe("2026-09-17");
    const added = await run(
      connector,
      dest,
      [pick(formId), pick(device)],
      done.state,
      "incremental",
    );
    expect(added.state.backfilledFrom).toBe("2026-12-01");
  });

  it("drops the state of a pick no longer chosen", async () => {
    const { connector } = fakeFields();
    const dest = new MemoryPickedDestination();
    const first = await run(connector, dest, [pick(formId), pick(device)], null, "incremental");
    const second = await run(connector, dest, [pick(formId)], first.state, "incremental");
    expect(Object.keys(pickStates(second.state))).toEqual([formId.id]);
  });

  it("skips a pick whose field the platform no longer has, keeping its rows", async () => {
    const { connector } = fakeFields();
    const dest = new MemoryPickedDestination();
    const first = await run(connector, dest, [pick(formId), pick(device)], null, "incremental");
    const held = dest.rows("conn_test").filter((r) => r.pick === formId.id).length;
    const gone = fakeFields({ missing: [formId.id] });
    const second = await run(
      gone.connector,
      dest,
      [pick(formId), pick(device)],
      first.state,
      "incremental",
    );
    expect(second.error).toBeUndefined();
    expect(second.missing).toEqual([formId.id]);
    expect(dest.rows("conn_test").filter((r) => r.pick === formId.id)).toHaveLength(held);
    expect(pickStates(second.state)[formId.id]).toEqual(pickStates(first.state)[formId.id]);
  });

  it("waits out a pick's cadence", async () => {
    const { connector, reads } = fakeFields();
    const dest = new MemoryPickedDestination();
    const slow = pick(formId, { cadenceHours: 6 });
    const first = await run(connector, dest, [slow], null, "incremental");
    reads.length = 0;
    const soon = await run(
      connector,
      dest,
      [slow],
      first.state,
      "incremental",
      () => "2026-12-15T14:00:00.000Z",
    );
    expect(reads).toHaveLength(0);
    expect(soon.state.lastSuccessAt).toBe("2026-12-15T14:00:00.000Z");
    await run(
      connector,
      dest,
      [slow],
      first.state,
      "incremental",
      () => "2026-12-15T18:00:00.000Z",
    );
    expect(reads).toHaveLength(1);
  });

  it("records a spent quota as a wait, and a failure without losing pick state", async () => {
    const quota = fakeFields({ fail: new QuotaExhaustedError("tokens", "2026-12-16T00:00:00Z") });
    const dest = new MemoryPickedDestination();
    const waited = await run(quota.connector, dest, [pick(formId)], null, "incremental");
    expect(waited.state).toMatchObject({
      status: "quota_exhausted",
      notBefore: "2026-12-16T00:00:00Z",
    });
  });

  it("holds a write that would drop most of a pick's rows", async () => {
    const { connector } = fakeFields();
    const dest = new MemoryPickedDestination();
    const first = await run(connector, dest, [pick(formId)], null, "incremental");
    const empty = fakeFields({ missing: [] });
    empty.connector.fields = {
      ...(empty.connector.fields as NonNullable<ConnectorDefinition["fields"]>),
      read: async () => ({ rows: [] }),
    };
    const second = await run(empty.connector, dest, [pick(formId)], first.state, "incremental");
    expect(second.windows[0]?.held).toMatch(/0 rows/);
    expect(second.state.status).toBe("failing");
  });
});

describe("readsConfig", () => {
  const { connector } = fakeFields();

  it("resets only the streams reading a changed key", () => {
    expect(streamsToReset(connector, { propertyId: "1" }, { propertyId: "2" })).toEqual([
      "events_daily",
      PICKED_STREAM,
    ]);
    expect(streamsToReset(connector, { propertyId: "1" }, { propertyId: "1", other: "x" })).toEqual(
      [PICKED_STREAM],
    );
  });

  it("never resets a stream when only the picks change", () => {
    expect(
      streamsToReset(connector, { propertyId: "1" }, { propertyId: "1", picks: [pick(formId)] }),
    ).toEqual([]);
  });

  it("resets every stream without readsConfig on any key but picks, as before", () => {
    const plain = {
      ...connector,
      streams: connector.streams.map(({ readsConfig: _r, ...s }) => s),
    };
    expect(streamsToReset(plain, { a: 1 }, { a: 2 })).toEqual(["events_daily", PICKED_STREAM]);
    expect(streamsToReset(plain, { a: 1 }, { a: 1, picks: [] })).toEqual([]);
  });

  it("compares only the part of the config a stream reads, in any key order", () => {
    const a = configReadBy(connector, "events_daily", { propertyId: "1", picks: [] });
    expect(configReadBy(connector, "events_daily", { other: true, propertyId: "1" })).toBe(a);
    expect(configReadBy(connector, PICKED_STREAM, { b: 1, a: { y: 1, x: 2 }, picks: [1] })).toBe(
      configReadBy(connector, PICKED_STREAM, { a: { x: 2, y: 1 }, b: 1 }),
    );
  });
});
