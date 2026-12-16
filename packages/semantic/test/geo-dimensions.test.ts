// Region and country (ADR 0031) against a real database: GA4 sessions read from their place
// re-cut only for a geo query, Shopify orders and sales by their order's place, an unknown place
// as null, inputs with no place answering null rather than 0, the wire schema, and tenant
// isolation.
import { randomUUID } from "node:crypto";
import { QueryRequest } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  shopifyOrders,
  shopifySales,
  webGeoDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, runQuery, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const ga4 = randomUUID();
const shop = randomUUID();
const google = randomUUID();
const ga4B = randomUUID();
const shopB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const measures = (sessions: number) => ({
  sourceTz: tz,
  currency: "USD",
  sessions,
  // Each measure its own number, so reading the wrong column shows.
  engagedSessions: sessions - 1,
  screenPageViews: sessions * 2,
  keyEvents: String(sessions % 7),
  totalRevenue: (sessions * 3).toFixed(2),
  userEngagementSeconds: 0,
  runId: run,
});
const geo = (
  workspaceId: string,
  connectionId: string,
  countryCode: string | null,
  region: string | null,
  channelGroup: string,
  sessions: number,
) => ({
  workspaceId,
  connectionId,
  date: "2026-03-02",
  countryCode,
  region,
  channelGroup,
  ...measures(sessions),
});
const order = (
  workspaceId: string,
  connectionId: string,
  orderId: string,
  place: [country: string | null, code: string | null, region: string | null],
  cents: number,
) => {
  const [countryCode, regionCode, region] = place;
  const at = new Date("2026-03-02T17:00:00Z");
  const common = {
    workspaceId,
    connectionId,
    reportDate: "2026-03-02",
    orderId,
    reportTz: tz,
    currency: "USD",
    countryCode,
    regionCode,
    region,
    runId: run,
  };
  return {
    order: { ...common, processedAt: at },
    sale: {
      ...common,
      saleId: `${orderId}/1`,
      happenedAt: at,
      actionType: "order",
      lineType: "product",
      quantity: 1,
      totalAmount: (cents / 100).toFixed(2),
      totalDiscountBeforeTaxes: "0",
      totalTax: "0",
    },
  };
};

describe.runIf(adminUrl)("queries by place", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["sessions"],
        from: "2026-03-02",
        to: "2026-03-02",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const table = (rows: { dimensions?: Record<string, string | null>; values: object }[]) =>
    rows.map((r) => [r.dimensions, r.values]);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_geo_dimensions");
    c = connect(db.appUrl, { max: 2 });
    for (const t of [
      "wh.web_sessions_daily",
      "wh.web_geo_daily",
      "wh.shopify_orders",
      "wh.shopify_sales",
      "wh.ad_campaign_daily",
    ]) {
      await inA((tx) =>
        tx.execute(sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`),
      );
    }
    for (const [ws, brandId, slug, g, s] of [
      [A, brand, "alpha", ga4, shop],
      [B, brandB, "bravo", ga4B, shopB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: slug,
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          [[g, "ga4"], [s, "shopify"], ...(ws === A ? [[google, "google-ads"]] : [])].map(
            ([id = "", provider = ""]) => ({
              workspaceId: ws,
              id,
              brandId,
              provider,
              externalAccountId: id,
              name: `${provider} account`,
            }),
          ),
        );
      });
    }
    await inA(async (tx) => {
      // The totals: what a query by anything but place reads.
      await tx.insert(webSessionsDaily).values({
        workspaceId: A,
        connectionId: ga4,
        date: "2026-03-02",
        channelGroup: "Paid Search",
        source: "google",
        medium: "cpc",
        ...measures(171),
      });
      await tx
        .insert(webGeoDaily)
        .values([
          geo(A, ga4, "US", "California", "Paid Search", 100),
          geo(A, ga4, "US", "California", "Organic Search", 30),
          geo(A, ga4, "US", "Texas", "Paid Search", 25),
          geo(A, ga4, "CA", "Ontario", "Direct", 10),
          geo(A, ga4, null, null, "Direct", 5),
        ]);
      const orders = [
        order(A, shop, "o1", ["US", "CA", "California"], 5000),
        order(A, shop, "o2", ["US", "CA", "California"], 3000),
        order(A, shop, "o3", ["US", "TX", "Texas"], 2000),
        order(A, shop, "o4", [null, null, null], 1000),
      ];
      await tx.insert(shopifyOrders).values(orders.map((o) => o.order));
      await tx.insert(shopifySales).values(orders.map((o) => o.sale));
      // The next day: GA4 totals its place re-cut hasn't caught up with, and a California return.
      await tx.insert(webSessionsDaily).values({
        workspaceId: A,
        connectionId: ga4,
        date: "2026-03-03",
        channelGroup: "Paid Search",
        source: "google",
        medium: "cpc",
        ...measures(40),
      });
      const back = order(A, shop, "o1", ["US", "CA", "California"], -1500).sale;
      await tx.insert(shopifySales).values({
        ...back,
        reportDate: "2026-03-03",
        saleId: "o1/2",
        happenedAt: new Date("2026-03-03T17:00:00Z"),
        actionType: "return",
      });
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: google,
        date: "2026-03-02",
        campaignId: "c1",
        sourceTz: tz,
        currency: "USD",
        impressions: 100,
        clicks: 10,
        spend: "25",
        runId: run,
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      // The same place as workspace A's, so only RLS tells them apart.
      await tx.insert(webGeoDaily).values(geo(B, ga4B, "US", "California", "Paid Search", 7));
      const o = order(B, shopB, "o1", ["US", "CA", "California"], 900);
      await tx.insert(shopifyOrders).values(o.order);
      await tx.insert(shopifySales).values(o.sale);
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads GA4's place re-cut only for a place, and its totals otherwise", async () => {
    expect((await query({})).rows.map((r) => r.values.sessions)).toEqual(["171"]);
    const byCountry = await query({ metrics: ["sessions", "spend"], groupBy: "geo.country" });
    expect(table(byCountry.rows)).toEqual([
      [{ "geo.country": "CA" }, { sessions: "10", spend: null }],
      [{ "geo.country": "US" }, { sessions: "155", spend: null }],
      [{ "geo.country": null }, { sessions: "5", spend: null }],
    ]);
    expect(byCountry.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "spend",
      input: "spend",
      dimension: "geo.country",
    });
    // Every GA4 sessions measure has the place re-cut, revenue in its currency.
    const rest = await query({
      metrics: ["engaged_sessions", "key_events", "web_total_revenue"],
      groupBy: "geo.country",
    });
    expect(rest.warnings).toEqual([]);
    expect(table(rest.rows)).toEqual([
      [
        { "geo.country": "CA" },
        { engaged_sessions: "9", key_events: "3", web_total_revenue: "30" },
      ],
      [
        { "geo.country": "US" },
        { engaged_sessions: "152", key_events: "8", web_total_revenue: "465" },
      ],
      [
        { "geo.country": null },
        { engaged_sessions: "4", key_events: "5", web_total_revenue: "15" },
      ],
    ]);
  });

  it("maps US states, and narrows them to a channel group", async () => {
    const us = { dimension: "geo.country", values: ["US"] };
    const states = await query({
      metrics: ["sessions", "page_views"],
      groupBy: "geo.region",
      filter: us,
    });
    expect(table(states.rows)).toEqual([
      [{ "geo.region": "California" }, { sessions: "130", page_views: "260" }],
      [{ "geo.region": "Texas" }, { sessions: "25", page_views: "50" }],
    ]);
    const paid = await query({
      groupBy: "geo.region",
      filter: [us, { dimension: "web.channel_group", values: ["Paid Search"] }],
    });
    expect(table(paid.rows)).toEqual([
      [{ "geo.region": "California" }, { sessions: "100" }],
      [{ "geo.region": "Texas" }, { sessions: "25" }],
    ]);
    const organic = await query({
      metrics: ["organic_sessions"],
      groupBy: "geo.region",
      filter: us,
    });
    expect(table(organic.rows)).toEqual([
      [{ "geo.region": "California" }, { organic_sessions: "30" }],
      // GA4 reported the day: Texas had no organic sessions, which is 0, not no data.
      [{ "geo.region": "Texas" }, { organic_sessions: "0" }],
    ]);
  });

  it("splits Shopify's orders, sales and AOV by the order's state", async () => {
    const byState = await query({
      metrics: ["orders", "revenue", "aov"],
      groupBy: "geo.region",
    });
    expect(table(byState.rows)).toEqual([
      [{ "geo.region": "California" }, { orders: "2", revenue: "80", aov: "40" }],
      [{ "geo.region": "Texas" }, { orders: "1", revenue: "20", aov: "20" }],
      [{ "geo.region": null }, { orders: "1", revenue: "10", aov: "10" }],
    ]);
    const california = await query({
      metrics: ["orders", "sessions"],
      filter: [
        { dimension: "geo.country", values: ["US"] },
        { dimension: "geo.region", values: ["California"] },
      ],
    });
    expect(california.rows.map((r) => r.values)).toEqual([{ orders: "2", sessions: "130" }]);
  });

  it("answers no data where GA4's place re-cut has no rows, and 0 where Shopify sold elsewhere", async () => {
    const day = { from: "2026-03-03", to: "2026-03-03" };
    expect((await query(day)).rows.map((r) => r.values.sessions)).toEqual(["40"]);
    const byState = await query({ ...day, groupBy: "geo.region" });
    expect(byState.rows).toEqual([]);
    const canada = await query({
      metrics: ["orders"],
      filter: { dimension: "geo.country", values: ["CA"] },
    });
    expect(canada.rows.map((r) => r.values)).toEqual([{ orders: "0" }]);
  });

  it("carries a return to its order's place", async () => {
    const both = { from: "2026-03-02", to: "2026-03-03" };
    const byState = await query({
      ...both,
      metrics: ["gross_sales", "returns"],
      groupBy: "geo.region",
      filter: { dimension: "geo.country", values: ["US"] },
    });
    expect(table(byState.rows)).toEqual([
      [{ "geo.region": "California" }, { gross_sales: "80", returns: "-15" }],
      [{ "geo.region": "Texas" }, { gross_sales: "20", returns: "0" }],
    ]);
  });

  it("has no place for sessions by source or medium", async () => {
    const bySource = await query({
      groupBy: "geo.region",
      filter: { dimension: "web.source", values: ["google"] },
    });
    expect(bySource.rows).toEqual([]);
    expect(bySource.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", metric: "sessions" }),
    );
  });

  it("has no place for a campaign dimension, so the two don't mix", async () => {
    const mixed = await query({
      metrics: ["sessions", "spend"],
      groupBy: "geo.region",
      filter: { dimension: "campaign_name", values: ["Brand"] },
    });
    expect(mixed.rows).toEqual([]);
    expect(mixed.warnings.map((w) => w.code)).toEqual(["not_by_dimension", "not_by_dimension"]);
  });

  it("takes the geo keys on the wire, and no other geo key", async () => {
    const request = {
      brand_id: brand,
      metrics: ["sessions@ga4"],
      from: "2026-03-02",
      to: "2026-03-02",
      granularity: "total",
      group_by: "geo.region",
      filter: { dimension: "geo.country", values: ["US"] },
    };
    expect(QueryRequest.safeParse(request).success).toBe(true);
    expect(QueryRequest.safeParse({ ...request, group_by: "geo.city" }).success).toBe(false);
    const response = await inA((tx) => runQuery(tx, QueryRequest.parse(request), { now }));
    expect(response.rows.map((r) => r.dimensions)).toEqual([
      { "geo.region": "California" },
      { "geo.region": "Texas" },
    ]);
  });

  it("keeps each workspace to its own rows", async () => {
    const mine = await query({ metrics: ["sessions", "orders"], groupBy: "geo.region" }, B, brandB);
    expect(table(mine.rows)).toEqual([
      [{ "geo.region": "California" }, { sessions: "7", orders: "1" }],
    ]);
    await c.tenant.withWorkspace(B, async (tx) => {
      for (const t of [webGeoDaily, shopifyOrders, shopifySales]) {
        const rows = await tx
          .select({ id: t.connectionId })
          .from(t)
          .where(inArray(t.connectionId, [ga4, shop]));
        expect(rows).toEqual([]);
      }
    });
    await expect(query({ groupBy: "geo.region" }, B, brand)).rejects.toThrow(/not found/);
    const theirs = await query({ metrics: ["orders"], groupBy: "geo.country" });
    expect(theirs.rows.map((r) => r.values.orders)).toEqual(["3", "1"]);
  });
});
