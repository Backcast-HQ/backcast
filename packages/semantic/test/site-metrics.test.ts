// GA4, Search Console and Klaviyo metrics over columns already landed (ADR 0032), against a real
// database: rates as ratios of sums, by GA4 channel and Search Console query, email inputs on the
// email channel only, no data versus 0, the internal intermediate, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  emailCampaignDaily,
  emailFlowDaily,
  searchDeviceDaily,
  searchQueryDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getMetric, queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const ga4 = randomUUID();
const gsc = randomUUID();
const klaviyo = randomUUID();
const klaviyoB = randomUUID();
const ga4B = randomUUID();
const gscB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const session = (
  date: string,
  channelGroup: string,
  sessions: number,
  engagedSessions: number,
  keyEvents: string,
  totalRevenue: string,
) => ({
  workspaceId: A,
  connectionId: ga4,
  date,
  channelGroup,
  source: "google",
  medium: channelGroup === "Paid Search" ? "cpc" : "organic",
  sourceTz: tz,
  currency: "USD",
  sessions,
  engagedSessions,
  screenPageViews: 0,
  keyEvents,
  totalRevenue,
  userEngagementSeconds: 0,
  runId: run,
});
const search = (impressions: number, positionImpressions: string) => ({
  workspaceId: A,
  connectionId: gsc,
  date: "2026-03-02",
  sourceTz: tz,
  impressions,
  clicks: 0,
  positionImpressions,
  runId: run,
});
const send = (
  workspaceId: string,
  connectionId: string,
  sendChannel: string,
  m: { recipients: number; bounced: number; conversions: number; value: string },
) => ({
  workspaceId,
  connectionId,
  date: "2026-03-02",
  sourceTz: tz,
  sendChannel,
  currency: "USD",
  recipients: m.recipients,
  delivered: m.recipients - m.bounced,
  bounced: m.bounced,
  opens: 0,
  clicks: 0,
  unsubscribes: 0,
  conversionMetricId: "placed_order",
  conversions: m.conversions,
  conversionValue: m.value,
  runId: run,
});

describe.runIf(adminUrl)("site, search and email metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["sessions"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_site_metrics");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      for (const table of [
        "wh.web_sessions_daily",
        "wh.search_device_daily",
        "wh.search_query_daily",
        "wh.email_campaign_daily",
        "wh.email_flow_daily",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [ga4, "ga4"],
          [gsc, "gsc"],
          [klaviyo, "klaviyo"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx
        .insert(webSessionsDaily)
        .values([
          session("2026-03-02", "Organic Search", 100, 60, "4", "50.25"),
          session("2026-03-02", "Paid Search", 40, 10, "1", "0"),
          session("2026-03-03", "Organic Search", 50, 30, "0", "10"),
        ]);
      await tx.insert(searchDeviceDaily).values([
        { ...search(1000, "2000"), device: "DESKTOP" }, // average position 2
        { ...search(500, "2500"), device: "MOBILE" }, // average position 5
      ]);
      await tx.insert(searchQueryDaily).values([
        { ...search(600, "600"), query: "shoes" },
        { ...search(300, "2700"), query: "boots" },
      ]);
      await tx.insert(emailCampaignDaily).values([
        {
          ...send(A, klaviyo, "email", {
            recipients: 1000,
            bounced: 20,
            conversions: 5,
            value: "250.50",
          }),
          campaignId: "k1",
        },
        // SMS never counts toward email inputs.
        {
          ...send(A, klaviyo, "sms", { recipients: 300, bounced: 1, conversions: 9, value: "90" }),
          campaignId: "k1",
        },
      ]);
      await tx.insert(emailFlowDaily).values({
        ...send(A, klaviyo, "email", {
          recipients: 200,
          bounced: 0,
          conversions: 2,
          value: "99.50",
        }),
        flowId: "f1",
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: brandB,
        name: "two",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: B,
        id: klaviyoB,
        brandId: brandB,
        provider: "klaviyo",
        externalAccountId: klaviyoB,
        name: "klaviyo account",
      });
      await tx.insert(emailFlowDaily).values({
        ...send(B, klaviyoB, "email", { recipients: 7, bounced: 7, conversions: 0, value: "0" }),
        flowId: "f9",
      });
      // The same channel and query as workspace A's, so only RLS tells them apart.
      await tx.insert(connections).values(
        [
          [ga4B, "ga4"],
          [gscB, "gsc"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: B,
          id,
          brandId: brandB,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx.insert(webSessionsDaily).values({
        ...session("2026-03-02", "Organic Search", 10, 1, "2", "3"),
        workspaceId: B,
        connectionId: ga4B,
      });
      await tx.insert(searchQueryDaily).values({
        ...search(10, "70"),
        workspaceId: B,
        connectionId: gscB,
        query: "shoes",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads GA4's engaged sessions, key events and revenue, the rate a ratio of sums", async () => {
    const metrics = ["engaged_sessions", "web_engagement_rate", "key_events", "web_total_revenue"];
    const total = await query({ metrics });
    expect(total.rows.map((r) => r.values)).toEqual([
      {
        engaged_sessions: "100",
        // 100 engaged of 190 sessions, not the mean of the days' rates.
        web_engagement_rate: "52.63157894736842105263157894736842",
        key_events: "5",
        web_total_revenue: "60.25",
      },
    ]);
    const byChannel = await query({ metrics, groupBy: "web.channel_group" });
    expect(byChannel.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values])).toEqual([
      [
        "Organic Search",
        {
          engaged_sessions: "90",
          web_engagement_rate: "60",
          key_events: "4",
          web_total_revenue: "60.25",
        },
      ],
      [
        "Paid Search",
        {
          engaged_sessions: "10",
          web_engagement_rate: "25",
          key_events: "1",
          web_total_revenue: "0",
        },
      ],
    ]);
  });

  it("averages search position weighted by impressions, overall and by query", async () => {
    const total = await query({ metrics: ["search_average_position"] });
    expect(total.rows.map((r) => r.values)).toEqual([{ search_average_position: "3" }]);
    const byQuery = await query({ metrics: ["search_average_position"], groupBy: "search.query" });
    expect(
      byQuery.rows.map((r) => [r.dimensions?.["search.query"], r.values.search_average_position]),
    ).toEqual([
      ["boots", "9"],
      ["shoes", "1"],
    ]);
    const byDevice = await query({
      metrics: ["search_average_position"],
      groupBy: "search.device",
    });
    expect(byDevice.rows.map((r) => r.values.search_average_position)).toEqual(["2", "5"]);
  });

  it("answers the internal intermediate", async () => {
    const result = await query({ metrics: ["search_position_impressions"] });
    expect(result.rows.map((r) => r.values)).toEqual([{ search_position_impressions: "4500" }]);
    expect(getMetric("search_average_position")).toMatchObject({
      unit: "ratio",
      direction: "down",
    });
    expect(getMetric("web_engagement_rate")).not.toEqual(getMetric("engagement_rate"));
  });

  it("adds Klaviyo campaigns and flows on the email channel, and no data on a day without", async () => {
    const metrics = [
      "email_recipients",
      "email_bounces",
      "email_bounce_rate",
      "email_conversions",
      "email_conversion_value",
    ];
    const total = await query({ metrics });
    expect(total.rows.map((r) => r.values)).toEqual([
      {
        email_recipients: "1200",
        email_bounces: "20",
        email_bounce_rate: "1.666666666666666666666666666666667",
        email_conversions: "7",
        email_conversion_value: "350",
      },
    ]);
    const byDay = await query({ metrics: ["email_recipients"], granularity: "day" });
    expect(byDay.rows.map((r) => [r.from, r.values.email_recipients])).toEqual([
      ["2026-03-02", "1200"],
      ["2026-03-03", null], // Klaviyo had no sends that day: no data, not 0
    ]);
  });

  it("keeps each workspace to its own rows", async () => {
    const mine = await query({ metrics: ["email_recipients", "email_bounce_rate"] }, B, brandB);
    expect(mine.rows.map((r) => r.values)).toEqual([
      { email_recipients: "7", email_bounce_rate: "100" },
    ]);
    const site = await query(
      { metrics: ["web_engagement_rate", "key_events"], groupBy: "web.channel_group" },
      B,
      brandB,
    );
    expect(site.rows.map((r) => r.values)).toEqual([
      { web_engagement_rate: "10", key_events: "2" },
    ]);
    const queries = await query(
      { metrics: ["search_average_position"], groupBy: "search.query" },
      B,
      brandB,
    );
    expect(queries.rows.map((r) => r.values)).toEqual([{ search_average_position: "7" }]);
    // RLS itself: B reads none of A's rows, even naming A's connections.
    await c.tenant.withWorkspace(B, async (tx) => {
      for (const table of [
        webSessionsDaily,
        searchQueryDaily,
        searchDeviceDaily,
        emailCampaignDaily,
        emailFlowDaily,
      ]) {
        const rows = await tx
          .select({ id: table.connectionId })
          .from(table)
          .where(inArray(table.connectionId, [ga4, gsc, klaviyo]));
        expect(rows).toEqual([]);
      }
    });
    for (const metrics of [
      ["web_engagement_rate"],
      ["search_average_position"],
      ["email_conversion_value"],
    ]) {
      await expect(query({ metrics }, B, brand)).rejects.toThrow(/not found/);
    }
  });
});
