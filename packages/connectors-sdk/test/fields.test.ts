import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  addDecimals,
  compareDecimals,
  defineConnector,
  defineStream,
  dimsKey,
  entryProblem,
  familyMetricKeys,
  fieldKeyName,
  landPickedRows,
  looksLikeEmail,
  PickedContractError,
  pickKey,
  picksOf,
  pickShapeProblem,
  readUnits,
  type ConnectorDefinition,
  type FieldFamily,
  type FieldPick,
  type PickedField,
  type ReadUnit,
} from "../src/index.ts";

const family: FieldFamily = {
  id: "event",
  label: "Events",
  cutOf: "events_daily",
  baseDimensions: ["eventName"],
  standardMetrics: [
    { id: "eventCount", type: "count", aggregation: "sum" },
    { id: "eventValue", type: "amount", aggregation: "sum" },
  ],
  rankBy: "eventCount",
};

const formId: PickedField = {
  id: "customEvent:form_id",
  kind: "dimension",
  family: "event",
  label: "Form ID",
};
const quoteValue: PickedField = {
  id: "customEvent:quote_value",
  kind: "metric",
  family: "event",
  label: "Quote value",
  type: "amount",
  aggregation: "sum",
};
const users: PickedField = {
  id: "activeUsers",
  kind: "metric",
  family: "event",
  label: "Users",
  type: "count",
  aggregation: "distinct",
};
const pick = (...fields: PickedField[]): FieldPick => ({
  key: pickKey(fields.map((f) => f.id)),
  fields,
});

const window = { from: "2026-12-01", to: "2026-12-07" };
const unit: ReadUnit = {
  pick: "customEvent:form_id",
  family: "event",
  dimensions: ["customEvent:form_id"],
  metrics: [
    { id: "eventCount", type: "count", aggregation: "sum" },
    { id: "eventValue", type: "amount", aggregation: "sum" },
    { id: "activeUsers", type: "count", aggregation: "distinct" },
  ],
  rankBy: "eventCount",
};
const row = (form: string | null, metric: string, value: string, extra: object = {}) => ({
  pick: unit.pick,
  date: "2026-12-02",
  period: "day",
  dims: { "customEvent:form_id": form },
  metric,
  value,
  ...extra,
});

describe("decimals", () => {
  it("adds and compares without a float", () => {
    expect(addDecimals("0.1", "0.2")).toBe("0.3");
    expect(addDecimals("-1.5", "1.5")).toBe("0");
    expect(addDecimals("12", "0.005")).toBe("12.005");
    expect(compareDecimals("9.9", "10")).toBeLessThan(0);
    expect(compareDecimals("-2", "-10")).toBeGreaterThan(0);
  });
});

describe("picks", () => {
  it("keys a pick by its sorted field ids", () => {
    expect(pickKey(["b", "a"])).toBe("a|b");
  });

  it("allows one metric, or one to four dimensions of one family", () => {
    expect(pickShapeProblem([formId], [family])).toBeNull();
    expect(pickShapeProblem([quoteValue], [family])).toBeNull();
    expect(pickShapeProblem([formId, { ...formId, id: "pagePath" }], [family])).toBeNull();
    expect(pickShapeProblem([formId, quoteValue], [family])).toMatch(/on its own/);
    const five = ["a", "b", "c", "d", "e"].map((id) => ({ ...formId, id }));
    expect(pickShapeProblem(five, [family])).toMatch(/at most 4/);
    expect(pickShapeProblem([formId, { ...formId, id: "x", family: "item" }], [family])).toMatch(
      /share a family/,
    );
    expect(pickShapeProblem([{ ...formId, family: "nope" }], [family])).toMatch(/no family/);
    expect(pickShapeProblem([formId, formId], [family])).toMatch(/twice/);
    expect(pickShapeProblem([{ ...quoteValue, aggregation: "ratio" }], [family])).toMatch(/rate/);
  });

  it("says why an entry can't be offered", () => {
    const base = {
      id: "x",
      kind: "dimension" as const,
      label: "X",
      family: "event",
      origin: "metadata" as const,
    };
    expect(entryProblem(base)).toBeNull();
    expect(entryProblem({ ...base, personal: true })).toMatch(/personal data/);
    expect(entryProblem({ ...base, standard: { key: "web.page" } })).toMatch(/Already/);
    expect(entryProblem({ ...base, blocked: "No access to revenue metrics." })).toBe(
      "No access to revenue metrics.",
    );
    expect(entryProblem({ ...base, kind: "metric", aggregation: "ratio" })).toMatch(/rate/);
  });

  it("reads picks from a stored config, and none when it holds none", () => {
    expect(picksOf({ propertyId: "1" })).toEqual([]);
    expect(picksOf({ picks: [pick(formId)] })).toEqual([pick(formId)]);
    expect(() => picksOf({ picks: [{ key: "x", fields: [] }] })).toThrow();
  });

  it("lands a dimension with the family's metrics and its picked metrics, a metric by the base", () => {
    const units = readUnits([family], [pick(formId), pick(quoteValue), pick(users)]);
    expect(units[0]).toEqual({
      pick: "customEvent:form_id",
      family: "event",
      dimensions: ["customEvent:form_id"],
      metrics: [
        { id: "eventCount", type: "count", aggregation: "sum" },
        { id: "eventValue", type: "amount", aggregation: "sum" },
        { id: "customEvent:quote_value", type: "amount", aggregation: "sum" },
        { id: "activeUsers", type: "count", aggregation: "distinct" },
      ],
      rankBy: "eventCount",
    });
    expect(units[1]).toMatchObject({
      dimensions: ["eventName"],
      metrics: [{ id: "customEvent:quote_value", aggregation: "sum" }],
      rankBy: "customEvent:quote_value",
    });
  });

  it("lands an unclassified metric as distinct", () => {
    const { aggregation: _classified, ...unclassified } = quoteValue;
    const [u] = readUnits([family], [pick(unclassified)]);
    expect(u?.metrics[0]?.aggregation).toBe("distinct");
  });
});

describe("fieldKeyName", () => {
  it("snake-cases the platform id, a colon as a dot", () => {
    expect(fieldKeyName({ id: "customEvent:form_id" })).toBe("custom_event.form_id");
    expect(fieldKeyName({ id: "segments.ad_network_type" })).toBe("segments.ad_network_type");
    expect(fieldKeyName({ id: "scrolledUsers" })).toBe("scrolled_users");
    expect(
      fieldKeyName({ id: "metrics.all_conversions_value", keyName: "all_conversions_value" }),
    ).toBe("all_conversions_value");
  });

  it("cuts an id past 64 characters with a hash, so two long ids never meet", () => {
    const a = fieldKeyName({ id: `customEvent:${"a".repeat(80)}_one` });
    const b = fieldKeyName({ id: `customEvent:${"a".repeat(80)}_two` });
    expect(a.length).toBeLessThanOrEqual(64);
    expect(a).not.toBe(b);
  });
});

describe("looksLikeEmail", () => {
  it("finds an address anywhere in a value", () => {
    expect(looksLikeEmail("someone@example.com")).toBe(true);
    expect(looksLikeEmail("sent by Someone <a.b+c@mail.example.co.uk>")).toBe(true);
    expect(looksLikeEmail("@handle")).toBe(false);
    expect(looksLikeEmail("50% off @ checkout")).toBe(false);
    expect(looksLikeEmail("user@localhost")).toBe(false);
  });

  it("stays fast on long runs a regular expression would backtrack over", () => {
    const start = performance.now();
    expect(looksLikeEmail(`${"!".repeat(50_000)}@${"!".repeat(50_000)}`)).toBe(false);
    expect(looksLikeEmail("a@".repeat(25_000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("landPickedRows", () => {
  it("keeps (not set) as null and drops zeros", () => {
    const { rows } = landPickedRows([unit], window, [
      row("(not set)", "eventCount", "4"),
      row(null, "eventValue", "2.5", { currency: "USD" }),
      row("contact", "eventCount", "0"),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.dims["customEvent:form_id"] === null)).toBe(true);
    expect(rows[0]?.dimsKey).toBe(dimsKey({ "customEvent:form_id": null }));
  });

  it("redacts an email-shaped value and merges what then shares a key", () => {
    const { rows, notes } = landPickedRows([unit], window, [
      row("someone@example.com", "eventCount", "2"),
      row("form for other@example.org", "eventCount", "3"),
    ]);
    expect(notes.redacted).toBe(2);
    expect(rows).toEqual([
      expect.objectContaining({ dims: { "customEvent:form_id": "(redacted)" }, amount: "5" }),
    ]);
  });

  it("cuts long values at 500 characters; a sum adds, a distinct count keeps the largest", () => {
    const long = "x".repeat(600);
    const { rows, notes } = landPickedRows([unit], window, [
      row(`${long}1`, "eventCount", "2"),
      row(`${long}2`, "eventCount", "3"),
      row(`${long}1`, "activeUsers", "4"),
      row(`${long}2`, "activeUsers", "7"),
    ]);
    expect(notes.cut).toBe(4);
    const value = (metric: string) => rows.find((r) => r.metric === metric)?.amount;
    expect(rows.every((r) => r.dims["customEvent:form_id"]?.length === 500)).toBe(true);
    expect(value("eventCount")).toBe("5");
    expect(value("activeUsers")).toBe("7");
  });

  it("keeps the top values a day by the ranking metric and folds the rest into (other)", () => {
    const raw = ["a", "b", "c", "d"].flatMap((form, i) => [
      row(form, "eventCount", String(10 - i)),
      row(form, "eventValue", "1.25", { currency: "USD" }),
    ]);
    raw.push(row("(other)", "eventCount", "1"));
    const { rows, notes } = landPickedRows([unit], window, raw, { cap: 2 });
    expect(notes.capped).toEqual([{ pick: unit.pick, date: "2026-12-02", period: "day" }]);
    const kept = rows.filter((r) => !r.folded).map((r) => r.dims["customEvent:form_id"]);
    expect(new Set(kept)).toEqual(new Set(["a", "b"]));
    const other = rows.filter((r) => r.folded);
    expect(other.every((r) => r.dims["customEvent:form_id"] === "(other)")).toBe(true);
    expect(other.find((r) => r.metric === "eventCount")?.amount).toBe("16"); // 8 + 7 + 1
    expect(other.find((r) => r.metric === "eventValue")?.amount).toBe("2.5");
  });

  it("folds the platform's own (other) row even under the cap", () => {
    const { rows, notes } = landPickedRows([unit], window, [row("(other)", "eventCount", "3")]);
    expect(notes.capped).toEqual([]);
    expect(rows).toEqual([expect.objectContaining({ folded: true, amount: "3" })]);
  });

  it("lands distinct counts per week and month, dated on the period's first day", () => {
    const { rows } = landPickedRows([unit], window, [
      row("a", "activeUsers", "9", { period: "week", date: "2026-12-07" }),
      row("a", "activeUsers", "30", { period: "month", date: "2026-12-01" }),
    ]);
    expect(rows.map((r) => r.period)).toEqual(["week", "month"]);
  });

  it.each([
    ["a pick not asked for", { pick: "other" }],
    ["a metric not asked for", { metric: "sessions" }],
    ["other dimensions", { dims: { pagePath: "/" } }],
    ["a summed metric by week", { period: "week", date: "2026-11-30" }],
    [
      "a week not dated on its Monday",
      { period: "week", date: "2026-12-02", metric: "activeUsers" },
    ],
    ["a day outside the window", { date: "2026-12-09" }],
    ["a float", { value: 1.5 }],
    ["a currency on a count", { currency: "USD" }],
  ])("refuses %s", (_name, change) => {
    expect(() =>
      landPickedRows([unit], window, [{ ...row("a", "eventCount", "1"), ...change }]),
    ).toThrow(PickedContractError);
  });

  it("refuses an amount without a currency, and a duplicate row", () => {
    expect(() => landPickedRows([unit], window, [row("a", "eventValue", "1")])).toThrow(/currency/);
    expect(() =>
      landPickedRows([unit], window, [row("a", "eventCount", "1"), row("a", "eventCount", "2")]),
    ).toThrow(/Duplicate/);
  });
});

describe("defineConnector with fields", () => {
  const stream = defineStream<unknown, unknown, { date: string; n: number }>({
    name: "events_daily",
    grain: "day",
    timeZone: "account",
    rowSchema: z.object({ date: z.string(), n: z.number() }),
    key: ["n"],
    read: async () => ({ rows: [], cursor: null }),
  });
  const connector = (overrides: Partial<ConnectorDefinition> = {}): ConnectorDefinition => ({
    id: "fake",
    name: "Fake",
    sdkVersion: 1,
    api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com/docs" },
    configSchema: z.object({}),
    credentialsSchema: z.object({}),
    rateLimit: { concurrency: 1 },
    streams: [stream],
    check: async () => ({ ok: true }),
    fields: {
      families: [family],
      catalog: async () => [],
      check: async () => ({ ok: true }),
      read: async () => ({ rows: [] }),
    },
    ...overrides,
  });

  it("accepts families that re-cut a stream and rank by a standard metric", () => {
    expect(() => defineConnector(connector())).not.toThrow();
  });

  it("refuses a family that re-cuts no stream, or ranks by another metric", () => {
    const bad = (f: Partial<FieldFamily>) =>
      connector({
        fields: {
          ...(connector().fields as NonNullable<ConnectorDefinition["fields"]>),
          families: [{ ...family, ...f }],
        },
      });
    expect(() => defineConnector(bad({ cutOf: "nope" }))).toThrow(/isn't a stream/);
    expect(() => defineConnector(bad({ rankBy: "sessions" }))).toThrow(/ranks by/);
  });

  it("maps a family's standard metrics by the catalog key each lands as, refusing bad keys", () => {
    const keyed: FieldFamily = {
      ...family,
      standardMetrics: [
        { id: "eventCount", type: "count", aggregation: "sum", key: "event_count" },
        // Landed for the pick's own use only: no key, so never read for the catalog's.
        { id: "eventValue", type: "amount", aggregation: "sum" },
      ],
    };
    expect(familyMetricKeys(keyed)).toEqual({ event_count: "eventCount" });
    expect(familyMetricKeys(family)).toEqual({});
    const withMetrics = (standardMetrics: FieldFamily["standardMetrics"]) =>
      connector({
        fields: {
          ...(connector().fields as NonNullable<ConnectorDefinition["fields"]>),
          families: [{ ...family, standardMetrics }],
        },
      });
    expect(() => defineConnector(withMetrics(keyed.standardMetrics))).not.toThrow();
    expect(() =>
      defineConnector(
        withMetrics([
          { id: "eventCount", type: "count", aggregation: "sum", key: "events" },
          { id: "eventValue", type: "amount", aggregation: "sum", key: "events" },
        ]),
      ),
    ).toThrow(/two metrics as one key/);
    expect(() =>
      defineConnector(
        withMetrics([{ id: "eventCount", type: "count", aggregation: "sum", key: "Event count" }]),
      ),
    ).toThrow(/isn't a catalog key/);
  });

  it("keeps the picked stream's name and the picks key to the SDK", () => {
    expect(() =>
      defineConnector(connector({ streams: [{ ...stream, name: "picked_fields" }] })),
    ).toThrow(/SDK's own stream/);
    expect(() =>
      defineConnector(connector({ streams: [{ ...stream, readsConfig: ["picks"] }] })),
    ).toThrow(/SDK's own key/);
  });
});
