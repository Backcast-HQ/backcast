// GA4's wider data (ADR 0033) against a real database: the funnel, new users, events, bounce rate
// and engagement time from the base report; the campaign, device, landing page, page and event
// re-cuts read only for a query by their keys; a row from before the funnel was landed as no data;
// measures a re-cut lacks answering null; and tenant isolation on every new query path.
import { randomUUID } from "node:crypto";
import { QueryRequest } from "@backcast/core";
import {
  brands,
  connect,
  connections,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const ga4 = randomUUID();
const ga4B = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const TABLES = [
  "wh.web_sessions_daily",
  "wh.web_campaign_daily",
  "wh.web_device_daily",
  "wh.web_landing_page_daily",
  "wh.web_page_daily",
  "wh.web_event_daily",
];

/** Every base measure, from sessions; amounts in USD. */
const measures = (sessions: number) => ({
  currency: "USD",
  sessions,
  engagedSessions: Math.round(sessions * 0.6),
  screenPageViews: sessions * 3,
  keyEvents: String(sessions / 20),
  totalRevenue: String(sessions * 2),
  userEngagementSeconds: sessions * 60,
  newUsers: Math.round(sessions * 0.4),
  eventCount: sessions * 10,
  addToCarts: Math.round(sessions / 10),
  checkouts: Math.round(sessions / 20),
  purchases: Math.round(sessions / 50),
  purchaseRevenue: String(sessions),
});
const row = (workspaceId: string, connectionId: string, date: string, channelGroup: string) => ({
  workspaceId,
  connectionId,
  date,
  channelGroup,
  sourceTz: tz,
  runId: run,
});

describe.runIf(adminUrl)("GA4's wider data", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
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
  const groups = (
    rows: { dimensions?: Record<string, string | null>; values: Record<string, string | null> }[],
    key: string,
    metric: string,
  ) => rows.map((r) => [r.dimensions?.[key], r.values[metric]]);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ga4_metrics");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brandId, conn] of [
      [A, "alpha", brand, ga4],
      [B, "bravo", brandB, ga4B],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of TABLES) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: slug,
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId,
          provider: "ga4",
          externalAccountId: conn,
          name: "GA4 property",
        });
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(webSessionsDaily).values([
        {
          ...row(A, ga4, "2026-03-02", "Paid Search"),
          ...measures(500),
          source: "google",
          medium: "cpc",
          eventValue: "30",
        },
        {
          ...row(A, ga4, "2026-03-02", "Organic Search"),
          ...measures(500),
          source: "google",
          medium: "organic",
          eventValue: "20",
        },
        // A day loaded before the funnel was: sessions, and no funnel at all.
        {
          ...row(A, ga4, "2026-03-01", "Organic Search"),
          source: "google",
          medium: "organic",
          currency: "USD",
          sessions: 100,
          engagedSessions: 50,
          screenPageViews: 200,
          keyEvents: "0",
          totalRevenue: "0",
          userEngagementSeconds: 1000,
        },
      ]);
      await tx.insert(webCampaignDaily).values([
        {
          ...row(A, ga4, "2026-03-02", "Paid Search"),
          ...measures(300),
          campaignName: "spring_sale",
          campaignId: "20001",
          source: "google",
          medium: "cpc",
        },
        {
          ...row(A, ga4, "2026-03-02", "Paid Search"),
          ...measures(200),
          campaignName: "(not set)",
          campaignId: "(not set)",
          source: "google",
          medium: "cpc",
        },
        {
          ...row(A, ga4, "2026-03-02", "Organic Search"),
          ...measures(500),
          campaignName: "(organic)",
          campaignId: "(not set)",
          source: "google",
          medium: "organic",
        },
      ]);
      await tx.insert(webDeviceDaily).values([
        {
          ...row(A, ga4, "2026-03-02", "Paid Search"),
          ...measures(500),
          deviceCategory: "mobile",
          newVsReturning: "new",
        },
        {
          ...row(A, ga4, "2026-03-02", "Organic Search"),
          ...measures(300),
          deviceCategory: "mobile",
          newVsReturning: "returning",
        },
        {
          ...row(A, ga4, "2026-03-02", "Organic Search"),
          ...measures(200),
          deviceCategory: "desktop",
          newVsReturning: "returning",
        },
      ]);
      await tx.insert(webLandingPageDaily).values([
        { ...row(A, ga4, "2026-03-02", "Organic Search"), ...measures(400), landingPage: "/" },
        {
          ...row(A, ga4, "2026-03-02", "Paid Search"),
          ...measures(500),
          landingPage: "/products/mug",
        },
        {
          ...row(A, ga4, "2026-03-02", "Organic Search"),
          ...measures(100),
          landingPage: "(other)",
          folded: true,
        },
      ]);
      const page = (pagePath: string, views: number, folded = false) => ({
        ...row(A, ga4, "2026-03-02", "Organic Search"),
        pagePath,
        folded,
        screenPageViews: views,
        eventCount: views * 3,
        keyEvents: "1",
        userEngagementSeconds: views * 10,
      });
      await tx
        .insert(webPageDaily)
        .values([page("/", 2000), page("/cart", 800), page("(other)", 200, true)]);
      const event = (eventName: string, eventCount: number, keyEvents: string, value: string) => ({
        ...row(A, ga4, "2026-03-02", "Paid Search"),
        currency: "USD",
        eventName,
        eventCount,
        keyEvents,
        eventValue: value,
      });
      await tx
        .insert(webEventDaily)
        .values([
          event("page_view", 9000, "0", "0"),
          event("purchase", 20, "20", "50"),
          event("generate_lead", 30, "30", "0"),
        ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(webCampaignDaily).values({
        ...row(B, ga4B, "2026-03-02", "Paid Search"),
        ...measures(7),
        campaignName: "spring_sale",
        campaignId: "20001",
        source: "google",
        medium: "cpc",
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers the funnel, new users, events and their rates from the base report", async () => {
    const totals = await query({
      metrics: [
        "new_users",
        "event_count",
        "add_to_carts",
        "checkouts",
        "web_purchases",
        "web_purchase_revenue",
        "event_value",
        "bounced_sessions",
        "web_bounce_rate",
        "average_engagement_time",
        "views_per_session",
        "web_purchase_rate",
        "cart_to_purchase_rate",
        "web_aov",
      ],
    });
    expect(totals.rows[0]?.values).toEqual({
      new_users: "400",
      event_count: "10000",
      add_to_carts: "100",
      checkouts: "50",
      web_purchases: "20",
      web_purchase_revenue: "1000",
      event_value: "50",
      bounced_sessions: "400",
      web_bounce_rate: "40",
      average_engagement_time: "60",
      views_per_session: "3",
      web_purchase_rate: "2",
      cart_to_purchase_rate: "20",
      web_aov: "50",
    });
  });

  it("leaves a day loaded before the funnel out of every funnel rate, splits included", async () => {
    const funnel = ["web_purchase_rate", "web_add_to_cart_rate", "new_user_share"];
    const both = await query({ metrics: funnel, from: "2026-03-01" });
    expect(both.rows[0]?.values).toEqual({
      web_purchase_rate: "2",
      web_add_to_cart_rate: "10",
      new_user_share: "40",
    });
    const byDevice = await query({ metrics: ["web_purchase_rate"], groupBy: "web.device" });
    expect(groups(byDevice.rows, "web.device", "web_purchase_rate")).toEqual([
      ["desktop", "2"],
      ["mobile", "2"],
    ]);
  });

  it("answers no data for the funnel on a day loaded before it, never 0", async () => {
    const days = await query({
      metrics: ["sessions", "web_purchases"],
      from: "2026-03-01",
      granularity: "day",
    });
    expect(days.rows.map((r) => [r.from, r.values.sessions, r.values.web_purchases])).toEqual([
      ["2026-03-01", "100", null],
      ["2026-03-02", "1000", "20"],
    ]);
  });

  it("splits by GA4 campaign through the campaign re-cut, with source, and (not set) as null", async () => {
    const byCampaign = await query({
      metrics: ["sessions", "web_purchases"],
      groupBy: "web.campaign",
      filter: { dimension: "web.source", values: ["google"] },
    });
    expect(groups(byCampaign.rows, "web.campaign", "web_purchases")).toEqual([
      ["(organic)", "10"],
      ["spring_sale", "6"],
      [null, "4"],
    ]);
  });

  it("splits by device and by new or returning", async () => {
    const byDevice = await query({ groupBy: "web.device" });
    expect(groups(byDevice.rows, "web.device", "sessions")).toEqual([
      ["desktop", "200"],
      ["mobile", "800"],
    ]);
    const returning = await query({
      metrics: ["new_users"],
      filter: { dimension: "web.new_vs_returning", values: ["returning"] },
    });
    expect(returning.rows[0]?.values.new_users).toBe("200");
  });

  it("splits by landing page and by page, leaving each folded tail out", async () => {
    const landing = await query({
      metrics: ["sessions", "organic_sessions"],
      groupBy: "web.landing_page",
    });
    expect(
      landing.rows.map((r) => [
        r.dimensions?.["web.landing_page"],
        r.values.sessions,
        r.values.organic_sessions,
      ]),
    ).toEqual([
      ["/", "400", "400"],
      ["/products/mug", "500", "0"],
    ]);
    const pages = await query({ metrics: ["page_views", "sessions"], groupBy: "web.page" });
    expect(groups(pages.rows, "web.page", "page_views")).toEqual([
      ["/", "2000"],
      ["/cart", "800"],
    ]);
    // A session views many pages: sessions don't split by one.
    expect(pages.rows.every((r) => r.values.sessions === null)).toBe(true);
    expect(pages.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "sessions",
      input: "sessions",
      dimension: "web.page",
    });
  });

  it("splits events, key events and event value by event name", async () => {
    const byEvent = await query({
      metrics: ["event_count", "key_events", "event_value"],
      groupBy: "web.event_name",
    });
    expect(
      byEvent.rows.map((r) => [
        r.dimensions?.["web.event_name"],
        r.values.event_count,
        r.values.key_events,
        r.values.event_value,
      ]),
    ).toEqual([
      ["generate_lead", "30", "30", "0"],
      ["page_view", "9000", "0", "0"],
      ["purchase", "20", "20", "50"],
    ]);
  });

  it("has no data for two keys no single re-cut holds", async () => {
    const mixed = await query({
      groupBy: "web.device",
      filter: { dimension: "web.campaign", values: ["spring_sale"] },
    });
    expect(mixed.rows).toEqual([]);
    expect(mixed.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", input: "sessions" }),
    );
  });

  it("takes the new keys on the wire, and a page path up to 500 characters", () => {
    const base = {
      brand_id: brand,
      metrics: ["sessions"],
      from: "2026-03-01",
      to: "2026-03-02",
      granularity: "total",
    };
    for (const key of [
      "web.campaign",
      "web.device",
      "web.new_vs_returning",
      "web.landing_page",
      "web.page",
      "web.event_name",
    ]) {
      expect(QueryRequest.safeParse({ ...base, group_by: key }).success, key).toBe(true);
    }
    const long = `/${"a".repeat(499)}`;
    expect(
      QueryRequest.safeParse({ ...base, filter: { dimension: "web.page", values: [long] } })
        .success,
    ).toBe(true);
    expect(
      QueryRequest.safeParse({ ...base, filter: { dimension: "web.page", values: [`${long}a`] } })
        .success,
    ).toBe(false);
  });

  it("keeps each workspace to its own rows on every new table", async () => {
    const mine = await query({ groupBy: "web.campaign" }, B, brandB);
    expect(groups(mine.rows, "web.campaign", "sessions")).toEqual([["spring_sale", "7"]]);
    // RLS itself: workspace B reads none of A's rows from any table these queries read, even
    // naming A's connection.
    await c.tenant.withWorkspace(B, async (tx) => {
      for (const table of [
        webSessionsDaily,
        webCampaignDaily,
        webDeviceDaily,
        webLandingPageDaily,
        webPageDaily,
        webEventDaily,
      ]) {
        const rows = await tx
          .select({ id: table.connectionId })
          .from(table)
          .where(inArray(table.connectionId, [ga4]));
        expect(rows).toEqual([]);
      }
    });
  });
});
