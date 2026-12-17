// Google Ads' fields capability (ADR 0044, step 4) against hand-built fixtures in the API's
// documented shapes (GoogleAdsFieldService and searchStream): every id, name and value invented.
import {
  defineConnector,
  entryProblem,
  familyMetricKeys,
  fieldKeyName,
  pickKey,
  runPickedSync,
  type FieldEntry,
  type FieldPick,
  type PickedField,
} from "@backcast/connectors-sdk";
import { MemoryPickedDestination, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { aggregationOf, pickedGaql } from "../src/fields.ts";
import { connector, type Config, type Credentials } from "../src/index.ts";
import fields from "./fixtures/fields.json";
import { type BodyRecording, replay } from "./replay.ts";

const config: Config = { customerId: "1234567890" };
const credentials: Credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const context = () => {
  const r = replay(fields as BodyRecording[]);
  return {
    ctx: testContext({ config, credentials, http: r.http, accountTimeZone: "America/Chicago" }),
    requests: r.requests,
  };
};
const support = connector.fields as NonNullable<typeof connector.fields>;

const dim = (id: string, family = "campaign"): PickedField => ({
  id,
  kind: "dimension",
  family,
  label: id,
});
const met = (id: string, aggregation: "sum" | "distinct", type: PickedField["type"] = "count") => ({
  id,
  kind: "metric" as const,
  family: "campaign",
  label: id,
  type,
  aggregation,
});
const pick = (...f: PickedField[]): FieldPick => ({ key: pickKey(f.map((x) => x.id)), fields: f });

const sync = async (picks: FieldPick[]) => {
  const { ctx, requests } = context();
  const dest = new MemoryPickedDestination();
  const result = await runPickedSync(connector, ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    picks,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  return { result, rows: dest.rows(ctx.connectionId), requests };
};

describe("google ads fields", () => {
  it("declares families the SDK accepts", () => {
    expect(() => defineConnector(connector)).not.toThrow();
    expect(support.families.map((f) => f.id)).toEqual(["campaign", "ad_group"]);
  });

  it("names the catalog key each core measure lands as in the campaign stream", () => {
    const core = {
      impressions: "metrics.impressions",
      clicks: "metrics.clicks",
      spend: "metrics.cost_micros",
      ad_conversions: "metrics.conversions",
      ad_conversion_value: "metrics.conversions_value",
      all_conversions: "metrics.all_conversions",
      all_conversion_value: "metrics.all_conversions_value",
    };
    for (const family of support.families) expect(familyMetricKeys(family)).toEqual(core);
  });

  it("lists the catalog from GoogleAdsFieldService, with what can't be offered and why", async () => {
    const catalog = await support.catalog(context().ctx);
    const byId = new Map<string, FieldEntry>(catalog.map((e) => [e.id, e]));
    expect(byId.get("segments.ad_network_type")).toMatchObject({
      kind: "dimension",
      family: "campaign",
      group: "Segments",
      label: "Ad network type",
      origin: "metadata",
    });
    expect(byId.get("campaign.bidding_strategy_type")?.family).toBe("campaign");
    expect(byId.get("ad_group.type")?.family).toBe("ad_group");
    // Time, repeated fields and resource names are never offered.
    for (const id of [
      "segments.date",
      "segments.week",
      "campaign.labels",
      "campaign.resource_name",
      "metrics.interaction_event_types",
    ]) {
      expect(byId.has(id), id).toBe(false);
    }
    expect(byId.get("segments.device")?.standard).toEqual({ key: "ad.device" });
    expect(byId.get("metrics.cost_micros")).toMatchObject({
      type: "amount",
      standard: { key: "spend" },
    });
    expect(byId.get("metrics.phone_calls")).toMatchObject({ type: "count", aggregation: "sum" });
    expect(byId.get("metrics.conversions_value")).toMatchObject({
      type: "amount",
      aggregation: "sum",
    });
    expect(entryProblem(byId.get("metrics.ctr") as FieldEntry)).toMatch(/rate/);
    expect(entryProblem(byId.get("metrics.search_impression_share") as FieldEntry)).toMatch(/rate/);
    expect(byId.get("metrics.unique_users")?.aggregation).toBe("distinct");
    // Keys drop `metrics.` and the micros.
    expect(fieldKeyName(byId.get("metrics.conversions_value") as FieldEntry)).toBe(
      "conversions_value",
    );
    expect(fieldKeyName(byId.get("segments.ad_network_type") as FieldEntry)).toBe(
      "segments.ad_network_type",
    );
  });

  it("classifies metrics by Google's names", () => {
    expect(aggregationOf("metrics.average_cpc", "INT64")).toBe("ratio");
    expect(aggregationOf("metrics.cost_per_conversion", "DOUBLE")).toBe("ratio");
    expect(aggregationOf("metrics.value_per_all_conversions", "DOUBLE")).toBe("ratio");
    expect(aggregationOf("metrics.video_views", "INT64")).toBe("sum");
    expect(aggregationOf("metrics.something_new", "DOUBLE")).toBeUndefined();
  });

  it("checks a pick against selectable_with: ok, refused, and people overlapping", async () => {
    const { ctx } = context();
    expect(await support.check(ctx, { fields: [dim("segments.ad_network_type")] })).toEqual({
      ok: true,
    });
    // Pairs with the conversion metrics only, which is enough to land.
    expect(await support.check(ctx, { fields: [dim("segments.conversion_action_name")] })).toEqual({
      ok: true,
    });
    const crossed = await support.check(ctx, {
      fields: [dim("segments.conversion_action_name"), dim("segments.device")],
    });
    expect(crossed).toMatchObject({ ok: false });
    expect(crossed.ok ? "" : crossed.reason).toMatch(/together/);
    expect(await support.check(ctx, { fields: [met("metrics.unique_users", "distinct")] })).toEqual(
      {
        ok: true,
        overlaps: ["metrics.unique_users"],
      },
    );
    expect(await support.check(ctx, { fields: [dim("segments.nope")] })).toMatchObject({
      ok: false,
    });
  });

  it("reads a picked segment with every core metric it pairs with, micros as amounts in the account's currency", async () => {
    const { result, rows, requests } = await sync([pick(dim("segments.ad_network_type"))]);
    expect(result.error).toBeUndefined();
    const query = requests.find((r) => r.body.includes("segments.ad_network_type"))?.body ?? "";
    expect(query).toContain(
      "FROM campaign WHERE segments.date BETWEEN '2026-11-01' AND '2026-12-07'",
    );
    const of = (date: string, network: string, metric: string) =>
      rows.find(
        (r) =>
          r.date === date && r.dims["segments.ad_network_type"] === network && r.metric === metric,
      );
    expect(of("2026-12-01", "SEARCH", "metrics.cost_micros")).toMatchObject({
      amount: "45.67",
      currency: "USD",
    });
    expect(of("2026-12-01", "SEARCH", "metrics.conversions")?.amount).toBe("3.5");
    expect(of("2026-12-01", "CONTENT", "metrics.impressions")?.amount).toBe("300");
    // Google left the zero out: no row, never a 0.
    expect(of("2026-12-01", "CONTENT", "metrics.conversions")).toBeUndefined();
  });

  it("reads a segment that pairs with conversions only, asking for nothing it can't report", async () => {
    const { result, rows, requests } = await sync([pick(dim("segments.conversion_action_name"))]);
    expect(result.error).toBeUndefined();
    const query = requests.find((r) => r.body.includes("conversion_action_name"))?.body ?? "";
    expect(query).not.toContain("metrics.impressions");
    expect(new Set(rows.map((r) => r.metric))).toEqual(
      new Set([
        "metrics.conversions",
        "metrics.conversions_value",
        "metrics.all_conversions",
        "metrics.all_conversions_value",
      ]),
    );
    expect(
      rows.find(
        (r) =>
          r.dims["segments.conversion_action_name"] === "Phone call lead" &&
          r.metric === "metrics.all_conversions_value",
      )?.amount,
    ).toBe("30.5");
  });

  it("reads a picked metric by campaign, and people per week and month with no date segment", async () => {
    const { result, rows, requests } = await sync([
      pick(met("metrics.phone_calls", "sum")),
      pick(met("metrics.unique_users", "distinct")),
    ]);
    expect(result.error).toBeUndefined();
    const calls = rows.filter((r) => r.metric === "metrics.phone_calls");
    expect(calls.map((r) => [r.dims["campaign.id"], r.amount]).sort()).toEqual([
      ["20000000001", "6"],
      ["20000000002", "2"],
    ]);
    const people = rows.filter((r) => r.metric === "metrics.unique_users");
    expect(people.every((r) => r.period !== "day")).toBe(true);
    expect(people.filter((r) => r.period === "month").map((r) => r.date)).toEqual([
      "2026-11-01",
      "2026-12-01",
    ]);
    expect(people.filter((r) => r.period === "week").map((r) => r.date)[0]).toBe("2026-11-02");
    const peopleQueries = requests.filter((r) => r.body.includes("metrics.unique_users"));
    expect(peopleQueries.every((r) => !r.body.includes("SELECT segments.date"))).toBe(true);
  });

  it("skips a field Google Ads no longer has, reading the rest", async () => {
    const { result, rows } = await sync([
      pick(met("metrics.retired_metric_x", "sum")),
      pick(met("metrics.phone_calls", "sum")),
    ]);
    expect(result.error).toBeUndefined();
    expect(result.missing).toEqual(["metrics.retired_metric_x"]);
    expect(rows.every((r) => r.metric === "metrics.phone_calls")).toBe(true);
  });

  it("builds picked GAQL from checked names only", () => {
    const span = { from: "2026-12-01", to: "2026-12-07" };
    expect(() =>
      pickedGaql({ resource: "campaign", fields: ["metrics.x; DROP"], span, byDay: true }),
    ).toThrow();
    expect(() => pickedGaql({ resource: "campaign x", fields: [], span, byDay: true })).toThrow();
    expect(
      pickedGaql({ resource: "campaign", fields: ["metrics.clicks"], span, byDay: false }),
    ).toBe(
      "SELECT metrics.clicks, customer.currency_code FROM campaign WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-07'",
    );
  });
});
