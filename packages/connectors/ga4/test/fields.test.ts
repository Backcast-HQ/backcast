// GA4's fields capability (ADR 0044, step 3) against hand-built fixtures in GA4's documented
// shapes (see fixtures/README.md): every id, label and value invented.
import {
  defineConnector,
  entryProblem,
  familyMetricKeys,
  pickKey,
  picksOf,
  pickStates,
  QuotaExhaustedError,
  runPickedSync,
  type FieldPick,
  type PickedField,
} from "@backcast/connectors-sdk";
import { MemoryPickedDestination, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { aggregationOf, familyOf } from "../src/fields.ts";
import { connector } from "../src/index.ts";
import fields from "./fixtures/fields.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

const credentials = {
  clientId: "fixture-client-id.apps.example.com",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-token",
  accessToken: "fixture-access-token",
};
const context = (exchanges: readonly Exchange[] = fields as Exchange[]) =>
  testContext({
    config: { propertyId: "123456789" },
    credentials,
    http: replay(exchanges).http,
    accountTimeZone: "America/New_York",
  });
const support = connector.fields as NonNullable<typeof connector.fields>;

const formId: PickedField = {
  id: "customEvent:form_id",
  kind: "dimension",
  family: "event",
  label: "Form ID",
};
const scrolled: PickedField = {
  id: "scrolledUsers",
  kind: "metric",
  family: "user",
  label: "Scrolled users",
  type: "count",
  aggregation: "distinct",
};
const gone: PickedField = { ...formId, id: "customEvent:retired_field", label: "Retired" };
const pick = (f: PickedField): FieldPick => ({ key: pickKey([f.id]), fields: [f] });

const sync = (picks: FieldPick[], ctx = context()) => {
  const dest = new MemoryPickedDestination();
  return runPickedSync(connector, ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    picks,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  }).then((result) => ({ result, rows: dest.rows(ctx.connectionId), ctx }));
};

describe("ga4 fields", () => {
  it("declares families the SDK accepts", () => {
    expect(() => defineConnector(connector)).not.toThrow();
    expect(support.families.map((f) => f.id)).toEqual(["event", "session", "user", "item"]);
  });

  it("names the catalog key each family metric lands as in the standard streams", () => {
    expect(Object.fromEntries(support.families.map((f) => [f.id, familyMetricKeys(f)]))).toEqual({
      event: { event_count: "eventCount", key_events: "keyEvents", event_value: "eventValue" },
      session: {
        sessions: "sessions",
        engaged_sessions: "engagedSessions",
        key_events: "keyEvents",
      },
      user: { web_users: "activeUsers", new_users: "newUsers" },
      item: {
        items_viewed: "itemsViewed",
        items_purchased: "itemsPurchased",
        item_revenue: "itemRevenue",
      },
    });
  });

  it("lists the property's catalog from getMetadata, with what can't be offered and why", async () => {
    const catalog = await support.catalog(context());
    const byId = new Map(catalog.map((e) => [e.id, e]));
    expect(byId.has("date")).toBe(false);
    expect(byId.get("customEvent:form_id")).toMatchObject({
      kind: "dimension",
      family: "event",
      origin: "metadata",
      label: "Form ID",
      group: "Custom",
    });
    expect(entryProblem(byId.get("customEvent:form_id") as never)).toBeNull();
    expect(byId.get("pagePath")?.standard).toEqual({ key: "web.page" });
    expect(entryProblem(byId.get("customUser:customer_email") as never)).toMatch(/personal/);
    expect(byId.get("firstUserSource")?.family).toBe("user");
    expect(byId.get("itemListName")?.family).toBe("item");
    expect(byId.get("eventValue")).toMatchObject({ type: "amount", aggregation: "sum" });
    expect(byId.get("scrolledUsers")).toMatchObject({ type: "count", aggregation: "distinct" });
    expect(byId.get("bounceRate")?.aggregation).toBe("ratio");
    expect(entryProblem(byId.get("averageSessionDuration") as never)).toMatch(/rate/);
    expect(byId.get("averageSessionDuration")).toMatchObject({ type: "duration", unit: "second" });
    expect(byId.get("totalRevenue")?.blocked).toMatch(/revenue/);
    expect(byId.get("customEvent:quote_value")).toMatchObject({
      type: "amount",
      aggregation: "sum",
    });
    // GA4's standard type and a custom metric it can't classify: landed per period.
    expect(byId.get("customEvent:form_starts")?.aggregation).toBe("sum");
    expect(byId.get("keyEvents")?.replaces).toEqual(["conversions"]);
  });

  it("classifies metrics and families by GA4's names", () => {
    expect(aggregationOf({ apiName: "sessionsPerUser", type: "TYPE_FLOAT" })).toBe("ratio");
    expect(aggregationOf({ apiName: "advertiserAdCostPerClick", type: "TYPE_CURRENCY" })).toBe(
      "ratio",
    );
    expect(aggregationOf({ apiName: "calcMetric:margin", type: "TYPE_FLOAT" })).toBe("ratio");
    expect(aggregationOf({ apiName: "somethingNew", type: "TYPE_STANDARD" })).toBeUndefined();
    expect(familyOf("customUser:plan")).toBe("user");
    expect(familyOf("customItem:color")).toBe("item");
    expect(familyOf("sessionSourceMedium")).toBe("session");
  });

  it("checks a pick with checkCompatibility: ok, incompatible, and overlapping people", async () => {
    expect(await support.check(context(), { fields: [formId] })).toEqual({ ok: true });
    const listName: PickedField = {
      id: "itemListName",
      kind: "dimension",
      family: "item",
      label: "List",
    };
    const refused = await support.check(context(), { fields: [listName] });
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? "" : refused.reason).toMatch(/can't report itemListName/);
    expect(await support.check(context(), { fields: [scrolled] })).toEqual({
      ok: true,
      overlaps: ["scrolledUsers"],
    });
  });

  it("reads a picked dimension: (not set) kept, the platform's (other) folded, long values cut, emails redacted, amounts with currency", async () => {
    const { result, rows } = await sync([pick(formId)]);
    expect(result.error).toBeUndefined();
    expect(result.notes).toMatchObject({ redacted: 3, cut: 2 });
    const of = (date: string, value: string | null, metric = "eventCount") =>
      rows.find(
        (r) => r.date === date && r.dims["customEvent:form_id"] === value && r.metric === metric,
      )?.amount;
    expect(of("2026-12-01", "contact")).toBe("12");
    expect(of("2026-12-01", "contact", "eventValue")).toBe("45.5");
    expect(rows.find((r) => r.metric === "eventValue")?.currency).toBe("USD");
    // GA4's blank and "(not set)" are one value, kept as null.
    expect(of("2026-12-01", null)).toBe("5");
    expect(rows.find((r) => r.folded && r.date === "2026-12-01")?.amount).toBe("2");
    expect(of("2026-12-02", "(redacted)")).toBe("1");
    // Two values the same past 500 characters are one, their counts added.
    const cut = rows.filter((r) => r.date === "2026-12-03" && r.metric === "eventCount");
    expect(cut).toHaveLength(1);
    expect(cut[0]?.amount).toBe("7");
    expect(cut[0]?.dims["customEvent:form_id"]).toHaveLength(500);
    // A zero isn't written.
    expect(rows.some((r) => r.amount === "0")).toBe(false);
  });

  it("keeps 2,000 values a day and folds the rest into (other)", async () => {
    const exchanges = structuredClone(fields) as Exchange[];
    const form = exchanges.find(
      (e) =>
        e.request.url.endsWith(":runReport") &&
        (JSON.stringify(e.request.body?.dimensions) ?? "").includes("form_id"),
    );
    const body = form?.response.body as {
      rows: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
      rowCount: number;
    };
    body.rows = Array.from({ length: 2003 }, (_, i) => ({
      dimensionValues: [{ value: "20261204" }, { value: `form-${String(i).padStart(4, "0")}` }],
      metricValues: [{ value: String(3000 - i) }, { value: "0" }, { value: "0" }],
    }));
    body.rowCount = body.rows.length;
    const { result, rows } = await sync([pick(formId)], context(exchanges));
    expect(result.notes.capped).toEqual([{ pick: formId.id, date: "2026-12-04", period: "day" }]);
    expect(rows.filter((r) => !r.folded)).toHaveLength(2000);
    // The three smallest: 1000 + 999 + 998.
    expect(rows.find((r) => r.folded)?.amount).toBe("2997");
  });

  it("reads a distinct metric per day, ISO week and month, never summed across them", async () => {
    const { result, rows } = await sync([pick(scrolled)]);
    expect(result.error).toBeUndefined();
    const at = (period: string) =>
      rows.filter((r) => r.period === period).map((r) => [r.date, r.amount]);
    expect(at("day")).toEqual([
      ["2026-12-01", "40"],
      ["2026-12-02", "38"],
    ]);
    expect(at("week")).toEqual([["2026-11-30", "95"]]);
    expect(at("month")).toEqual([["2026-12-01", "120"]]);
  });

  it("skips a field GA4 no longer has, reading the rest", async () => {
    const { result, rows } = await sync([pick(gone), pick(formId)]);
    expect(result.error).toBeUndefined();
    expect(result.missing).toEqual([gone.id]);
    expect(rows.every((r) => r.pick === formId.id)).toBe(true);
    expect(Object.keys(pickStates(result.state))).toEqual([formId.id]);
  });

  it("reports the property's hourly tokens, and stops picks at half of what was left", async () => {
    const exchanges = structuredClone(fields) as Exchange[];
    const quota = (i: number, remaining: number) => {
      const body = exchanges[i]?.response.body as { propertyQuota: { tokensPerHour: object } };
      body.propertyQuota.tokensPerHour = { consumed: 14_000 - remaining, remaining };
    };
    const formAt = exchanges.findIndex(
      (e) =>
        (JSON.stringify(e.request.body?.dimensions) ?? "").includes("form_id") &&
        e.request.url.endsWith(":runReport"),
    );
    const dayAt = exchanges.findIndex(
      (e) =>
        JSON.stringify(e.request.body?.dimensions) ===
        JSON.stringify([{ name: "date" }, { name: "sessionDefaultChannelGroup" }]),
    );
    quota(formAt, 10_000);
    quota(dayAt, 4_000);
    const { result, ctx } = await sync([pick(formId), pick(scrolled)], context(exchanges));
    expect(ctx.usage[0]).toEqual({ scope: "account", usedPercent: 29 });
    expect(result.error).toBeInstanceOf(QuotaExhaustedError);
    expect(result.state.status).toBe("quota_exhausted");
    // The next hour, when GA4 refills the property's hourly tokens.
    expect(result.state.notBefore).toMatch(/T\d{2}:00:00\.000Z$/);
  });

  it("keeps picks in a connection's config the connector reads", () => {
    expect(picksOf({ propertyId: "1", picks: [pick(formId)] })).toEqual([pick(formId)]);
  });
});
