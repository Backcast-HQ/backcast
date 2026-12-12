// queryMetrics against a real database: picking a brand's rows, FX per day, ratios of sums,
// zero versus no data, warnings, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  syncState,
  emailCampaignDaily,
  emailFlowDaily,
  merchantPerformanceDaily,
  setLeadEvents,
  shopifyOrders,
  shopifySales,
  webKeyEventDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, QueryError, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID(); // USD, New York
const gbpBrand = randomUUID(); // GBP, London
const otherBrand = randomUUID(); // in workspace B
const conn = {
  google: randomUUID(),
  meta: randomUUID(),
  hidden: randomUUID(),
  ga4: randomUUID(),
  klaviyo: randomUUID(),
  shopify: randomUUID(),
  gbpGoogle: randomUUID(),
  merchant: randomUUID(),
  otherMerchant: randomUUID(),
  other: randomUUID(),
};
const run = randomUUID();

const ad = (
  workspaceId: string,
  connectionId: string,
  date: string,
  m: { spend: string; impressions: number; clicks: number; currency?: string; tz?: string },
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "c1",
  sourceTz: m.tz ?? "America/New_York",
  currency: m.currency ?? "USD",
  impressions: m.impressions,
  clicks: m.clicks,
  spend: m.spend,
  runId: run,
});

const web = (date: string, channelGroup: string, sessions: number) => ({
  workspaceId: A,
  connectionId: conn.ga4,
  date,
  channelGroup,
  source: "google",
  medium: "organic",
  sourceTz: "America/New_York",
  currency: "USD",
  sessions,
  engagedSessions: 0,
  screenPageViews: sessions * 2,
  keyEvents: "0",
  totalRevenue: "0",
  userEngagementSeconds: 0,
  runId: run,
});

const listing = (
  workspaceId: string,
  connectionId: string,
  date: string,
  marketingMethod: string,
  m: { clicks: number; impressions: number; conversions: string | null; value?: string },
) => ({
  workspaceId,
  connectionId,
  date,
  marketingMethod,
  customerCountry: "US",
  sourceTz: "America/New_York",
  clicks: m.clicks,
  impressions: m.impressions,
  conversions: m.conversions,
  conversionValue: m.value ?? null,
  currency: m.value === undefined ? null : "EUR",
  currencyKey: m.value === undefined ? "" : "EUR",
  runId: run,
});

const email = (sendChannel: string, delivered: number, opens: number) => ({
  workspaceId: A,
  connectionId: conn.klaviyo,
  date: "2026-03-02",
  sourceTz: "America/New_York",
  sendChannel,
  currency: "USD",
  recipients: delivered,
  delivered,
  bounced: 0,
  opens,
  clicks: 0,
  unsubscribes: 0,
  conversionMetricId: "m1",
  conversions: 0,
  conversionValue: "0",
  runId: run,
});

describe.runIf(adminUrl)("queryMetrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_query");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      // EUR-based, as ECB publishes: EUR to USD direct, USD to GBP across EUR.
      await admin.query(`insert into wh.fx_rates values
        ('2026-03-02', 'EUR', 'USD', 1.1, 'ecb'),
        ('2026-03-02', 'EUR', 'GBP', 0.88, 'ecb'),
        ('2026-03-05', 'USD', 'CHF', 0.9, 'own'),
        ('2026-03-05', 'GBP', 'CHF', 1.125, 'own')`);
    } finally {
      await admin.end();
    }
    const link = (id: string, brandId: string, provider: string, inReports = true) => ({
      workspaceId: A,
      id,
      brandId,
      provider,
      externalAccountId: id,
      name: provider,
      inReports,
    });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values([
        {
          workspaceId: A,
          id: brand,
          name: "one",
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        },
        {
          workspaceId: A,
          id: gbpBrand,
          name: "two",
          reportingTimeZone: "Europe/London",
          reportingCurrency: "GBP",
        },
      ]);
      await tx
        .insert(connections)
        .values([
          link(conn.google, brand, "google-ads"),
          link(conn.meta, brand, "meta-ads"),
          link(conn.hidden, brand, "google-ads", false),
          link(conn.ga4, brand, "ga4"),
          link(conn.klaviyo, brand, "klaviyo"),
          link(conn.shopify, brand, "shopify"),
          link(conn.gbpGoogle, gbpBrand, "google-ads"),
          link(conn.merchant, brand, "merchant-center"),
        ]);
      for (const table of [
        "wh.ad_campaign_daily",
        "wh.web_sessions_daily",
        "wh.web_key_event_daily",
        "wh.email_campaign_daily",
        "wh.email_flow_daily",
        "wh.shopify_orders",
        "wh.shopify_sales",
        "wh.merchant_performance_daily",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(adCampaignDaily).values([
        ad(A, conn.google, "2026-03-02", { spend: "10", impressions: 1000, clicks: 10 }),
        ad(A, conn.google, "2026-03-03", { spend: "20.50", impressions: 3000, clicks: 60 }),
        ad(A, conn.meta, "2026-03-02", {
          spend: "5",
          impressions: 1000,
          clicks: 2,
          currency: "EUR",
          tz: "Europe/Berlin",
        }),
        // No EUR rate on this day.
        ad(A, conn.meta, "2026-03-09", {
          spend: "4",
          impressions: 100,
          clicks: 1,
          currency: "EUR",
          tz: "Europe/Berlin",
        }),
        // Nothing to convert on a day with no rate.
        ad(A, conn.meta, "2026-03-11", {
          spend: "0",
          impressions: 0,
          clicks: 0,
          currency: "EUR",
          tz: "Europe/Berlin",
        }),
        ad(A, conn.gbpGoogle, "2026-03-05", { spend: "10", impressions: 1, clicks: 1 }),
        // Not in reports, and another brand's account: neither counts for the brand.
        ad(A, conn.hidden, "2026-03-02", { spend: "1000", impressions: 1, clicks: 1 }),
        ad(A, conn.gbpGoogle, "2026-03-02", { spend: "10", impressions: 1, clicks: 1 }),
      ]);
      await tx
        .insert(webSessionsDaily)
        .values([
          web("2026-03-02", "Organic Search", 5),
          web("2026-03-02", "Direct", 7),
          web("2026-03-03", "Direct", 3),
        ]);
      await tx.insert(emailCampaignDaily).values([
        { ...email("email", 100, 40), campaignId: "c1" },
        { ...email("sms", 999, 999), campaignId: "c2" },
      ]);
      await tx.insert(emailFlowDaily).values([{ ...email("email", 50, 5), flowId: "f1" }]);
      await tx.insert(merchantPerformanceDaily).values([
        listing(A, conn.merchant, "2026-03-02", "ORGANIC", {
          clicks: 40,
          impressions: 2000,
          conversions: "1.5",
          value: "100",
        }),
        // Shopping ads: Google Ads already counts these clicks, and gives no conversions here.
        listing(A, conn.merchant, "2026-03-02", "ADS", {
          clicks: 999,
          impressions: 99999,
          conversions: null,
        }),
        // A day with only Shopping rows: the account reported it, so free listings read 0.
        listing(A, conn.merchant, "2026-03-03", "ADS", {
          clicks: 5,
          impressions: 50,
          conversions: null,
        }),
      ]);
      await tx.insert(shopifyOrders).values(
        ["o1", "o2"].map((orderId, i) => ({
          workspaceId: A,
          connectionId: conn.shopify,
          reportDate: "2026-03-02",
          orderId,
          processedAt: new Date("2026-03-02T15:00:00Z"),
          reportTz: "America/New_York",
          currency: "USD",
          cancelledAt: i === 1 ? new Date("2026-03-03T15:00:00Z") : null,
          runId: run,
        })),
      );
      const sale = (
        saleId: string,
        orderId: string,
        day: string,
        lineType: string,
        totalAmount: string,
        totalTax: string,
        actionType = "order",
        discount = "0",
      ) => ({
        workspaceId: A,
        connectionId: conn.shopify,
        reportDate: day,
        saleId,
        orderId,
        happenedAt: new Date(`${day}T15:00:00Z`),
        reportTz: "America/New_York",
        currency: "USD",
        actionType,
        lineType,
        // Shopify signs a line taken back negative; shipping and tips have no quantity.
        quantity:
          lineType !== "product" ? null : ["order", "order_edit"].includes(actionType) ? 1 : -1,
        totalAmount,
        totalDiscountBeforeTaxes: discount,
        totalTax,
        runId: run,
      });
      await tx.insert(shopifySales).values([
        // $15 off before tax: 115 of goods, 100 after the discount, plus 20 tax.
        sale("s1", "o1", "2026-03-02", "product", "120", "20", "order", "15"),
        sale("s2", "o1", "2026-03-02", "shipping", "10", "0"),
        sale("s3", "o1", "2026-03-02", "tip", "5", "0"),
        sale("s4", "o2", "2026-03-02", "product", "60", "10"),
        // A partial return of o1, and o2 canceled: negative sales on the day they happened.
        sale("s5", "o1", "2026-03-03", "product", "-50", "-5", "return"),
        // The shop kept a $10 restocking fee on that return.
        sale("s7", "o1", "2026-03-03", "adjustment", "10", "0", "return"),
        sale("s6", "o2", "2026-03-03", "product", "-60", "-10", "return"),
        // A refund with no return, and an edit that added an item: $10 back, $25 more sold.
        sale("s8", "o2", "2026-03-04", "product", "-12", "-2", "refund"),
        sale("s9", "o2", "2026-03-04", "product", "30", "5", "order_edit"),
        // A price change on an earlier line: no money here, and never a unit returned.
        sale("s10", "o1", "2026-03-04", "product", "0", "0", "update"),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: otherBrand,
        name: "three",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: B,
        id: conn.otherMerchant,
        brandId: otherBrand,
        provider: "merchant-center",
        externalAccountId: "other",
        name: "merchant-center",
      });
      await tx.execute(
        sql`select ensure_month_partitions('wh.merchant_performance_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.insert(merchantPerformanceDaily).values(
        listing(B, conn.otherMerchant, "2026-03-02", "ORGANIC", {
          clicks: 7,
          impressions: 70,
          conversions: "0",
        }),
      );
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums the brand's accounts in reports, converting each day at that day's rate", async () => {
    const result = await query({ metrics: ["spend", "impressions", "clicks"] });
    // 10 + 20.50 USD, plus 5 EUR at 1.1 on the 2nd.
    expect(result.rows).toEqual([
      {
        from: "2026-03-02",
        to: "2026-03-08",
        values: { spend: "36", impressions: "5000", clicks: "72" },
      },
    ]);
    expect(result.currency).toBe("USD");
    expect(result.timeZone).toBe("America/New_York");
  });

  it("computes rates as ratios of sums, not averages of daily rates", async () => {
    const { rows } = await query({ metrics: ["ctr", "cost_per_click"] });
    // 72 clicks / 5000 impressions; daily CTRs would average about 1.4.
    expect(rows[0]?.values).toEqual({ ctr: "1.44", cost_per_click: "0.5" });
  });

  it("converts through a third currency, quoted either way round", async () => {
    const { rows, currency } = await query({
      brandId: gbpBrand,
      metrics: ["spend"],
      granularity: "day",
      to: "2026-03-05",
    });
    expect(currency).toBe("GBP");
    // 2nd: 10 USD = 10 / 1.1 EUR = 10 * 0.88 / 1.1 GBP. 5th: 10 USD = 9 CHF = 9 / 1.125 GBP.
    expect(rows.map((r) => r.values.spend)).toEqual(["8", null, null, "8"]);
  });

  it("doesn't need a rate for an amount of zero", async () => {
    const { rows, warnings } = await query({
      metrics: ["spend"],
      from: "2026-03-11",
      to: "2026-03-11",
    });
    expect(rows[0]?.values.spend).toBe("0");
    expect(warnings.some((w) => w.code === "missing_fx_rate")).toBe(false);
  });

  it("warns when the range starts before the first day data retention keeps", async () => {
    // 13 months on April 10, 2027 keeps from April 2026: March 2026 was removed.
    const now = new Date("2027-04-10T12:00:00Z");
    const cut = await query({ metrics: ["spend"], now, whRetentionMonths: 13 });
    expect(cut.warnings).toContainEqual({
      code: "data_retention",
      months: 13,
      removedBefore: "2026-04-01",
    });
    const all = await query({ metrics: ["spend"], now, whRetentionMonths: null });
    expect(all.warnings.some((w) => w.code === "data_retention")).toBe(false);
    const kept = await query({ metrics: ["spend"], now, whRetentionMonths: 25 });
    expect(kept.warnings.some((w) => w.code === "data_retention")).toBe(false);
  });

  it("stops at the last finished day in the brand's zone", async () => {
    // 03:00 UTC on the 4th is still the 3rd in New York, so the 2nd is the last whole day.
    const result = await query({ metrics: ["spend"], now: new Date("2026-03-04T03:00:00Z") });
    expect(result.completeThrough).toBe("2026-03-02");
    expect(result.rows).toEqual([
      { from: "2026-03-02", to: "2026-03-02", values: { spend: "15.5" } },
    ]);
    const early = await query({ metrics: ["spend"], now: new Date("2026-03-02T12:00:00Z") });
    expect(early.rows).toEqual([]);
    expect(early.completeThrough).toBe("2026-03-01");
  });

  it("stops where the streams feeding the answer have synced through", async () => {
    const state = (connectionId: string, stream: string, completeThrough: string) => ({
      workspaceId: A,
      connectionId,
      stream,
      completeThrough,
    });
    await inA((tx) =>
      tx.insert(syncState).values([
        state(conn.google, "campaign_performance_daily", "2026-03-05"),
        // Not feeding spend: GA4, and Google's other stream.
        state(conn.ga4, "sessions_by_channel_daily", "2026-03-03"),
        state(conn.google, "conversion_action_daily", "2026-03-02"),
        // Not in reports.
        state(conn.hidden, "campaign_performance_daily", "2026-03-02"),
      ]),
    );
    try {
      // Meta has never finished a clean run: it landed nothing, so it holds nothing back.
      const spend = await query({ metrics: ["spend"], granularity: "day" });
      expect(spend.completeThrough).toBe("2026-03-05");
      expect(spend.rows.at(-1)?.to).toBe("2026-03-05");
      // Says which stream held it back.
      expect(spend.warnings.filter((w) => w.code === "sync_behind")).toEqual([
        {
          code: "sync_behind",
          connectionId: conn.google,
          stream: "campaign_performance_daily",
          completeThrough: "2026-03-05",
        },
      ]);
      const sessions = await query({ metrics: ["sessions", "spend"] });
      expect(sessions.completeThrough).toBe("2026-03-03");
      expect(
        sessions.warnings.flatMap((w) => (w.code === "sync_behind" ? [w.completeThrough] : [])),
      ).toEqual(["2026-03-03", "2026-03-05"]);
      expect(sessions.rows).toEqual([
        expect.objectContaining({ from: "2026-03-02", to: "2026-03-03" }),
      ]);
      // Another workspace's sync state, even for the same provider and stream, changes nothing.
      const otherConnection = randomUUID();
      await c.tenant.withWorkspace(B, async (tx) => {
        await tx.insert(connections).values({
          workspaceId: B,
          id: otherConnection,
          brandId: otherBrand,
          provider: "google-ads",
          externalAccountId: "b-1",
          name: "b",
        });
        await tx.insert(syncState).values({
          workspaceId: B,
          connectionId: otherConnection,
          stream: "campaign_performance_daily",
          completeThrough: "2026-03-01",
        });
      });
      expect((await query({ metrics: ["spend"] })).completeThrough).toBe("2026-03-05");
      // A disabled connection no longer syncs, so it no longer holds the brand back.
      await inA((tx) =>
        tx.update(connections).set({ enabled: false }).where(eq(connections.id, conn.ga4)),
      );
      expect((await query({ metrics: ["sessions", "spend"] })).completeThrough).toBe("2026-03-05");
    } finally {
      await inA(async (tx) => {
        await tx.delete(syncState);
        await tx.update(connections).set({ enabled: true }).where(eq(connections.id, conn.ga4));
      });
    }
  });

  it("returns null with a warning when a day has no rate, never a partial sum", async () => {
    const { rows, warnings } = await query({
      metrics: ["spend", "clicks"],
      from: "2026-03-02",
      to: "2026-03-10",
      granularity: "week",
    });
    expect(rows.map((r) => r.values)).toEqual([
      { spend: "36", clicks: "72" },
      { spend: null, clicks: "1" },
    ]);
    expect(warnings).toContainEqual({
      code: "missing_fx_rate",
      currency: "EUR",
      date: "2026-03-09",
    });
  });

  it("returns null for a day with no rows, and 0 for a day the source reported", async () => {
    const { rows } = await query({
      metrics: ["spend", "organic_sessions", "sessions"],
      from: "2026-03-03",
      to: "2026-03-04",
      granularity: "day",
    });
    expect(rows.map((r) => r.values)).toEqual([
      { spend: "20.5", organic_sessions: "0", sessions: "3" },
      { spend: null, organic_sessions: null, sessions: null },
    ]);
  });

  it("adds email campaigns and flows, email only", async () => {
    const { rows } = await query({ metrics: ["delivered", "opens", "open_rate"] });
    expect(rows[0]?.values).toEqual({ delivered: "150", opens: "45", open_rate: "30" });
  });

  it("reads free listings only, never Shopping ads, from Merchant Center", async () => {
    const { rows } = await query({
      metrics: [
        "listing_clicks",
        "listing_impressions",
        "listing_conversions",
        "listing_conversion_value",
        "listing_ctr",
        "listing_conversion_rate",
        "clicks",
        "search_clicks",
      ],
      from: "2026-03-02",
      to: "2026-03-04",
      granularity: "day",
    });
    expect(rows.map((r) => r.values)).toEqual([
      {
        listing_clicks: "40",
        listing_impressions: "2000",
        listing_conversions: "1.5",
        // 100 EUR at 1.1.
        listing_conversion_value: "110",
        listing_ctr: "2",
        listing_conversion_rate: "3.75",
        // Free listing clicks never add into paid (Google 10, Meta 2) or organic search clicks.
        clicks: "12",
        search_clicks: null,
      },
      expect.objectContaining({ listing_clicks: "0", listing_conversions: "0" }),
      expect.objectContaining({ listing_clicks: null, listing_conversions: null }),
    ]);
  });

  it("reads only its own workspace's Merchant Center rows", async () => {
    const own = await c.tenant.withWorkspace(B, (tx) =>
      queryMetrics(tx, {
        brandId: otherBrand,
        from: "2026-03-02",
        to: "2026-03-02",
        granularity: "total",
        metrics: ["listing_clicks"],
      }),
    );
    expect(own.rows[0]?.values).toEqual({ listing_clicks: "7" });
    await expect(query({ brandId: otherBrand, metrics: ["listing_clicks"] })).rejects.toThrow(
      QueryError,
    );
  });

  it("takes whole-store revenue as net sales: product lines less tax, returns netted", async () => {
    const { rows } = await query({
      metrics: ["revenue", "aov"],
      granularity: "day",
      to: "2026-03-04",
    });
    // 2nd: (120 - 20) + (60 - 10); shipping and the tip count nowhere. 3rd: -45 and -50 back,
    // less the $10 fee the shop kept. 4th: $25 added by an edit, $10 refunded without a return.
    expect(rows.map((r) => r.values.revenue)).toEqual(["150", "-85", "15"]);
    const [total] = (await query({ metrics: ["revenue", "aov"] })).rows;
    // AOV is net sales over every order, the canceled one included (ADR 0009).
    expect(total?.values).toEqual({ revenue: "80", aov: "40" });
    // Another workspace's sales never reach this brand's revenue.
    const elsewhere = randomUUID();
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: B,
        id: elsewhere,
        brandId: otherBrand,
        provider: "shopify",
        externalAccountId: "b-shop",
        name: "b",
      });
      await tx.insert(shopifySales).values({
        workspaceId: B,
        connectionId: elsewhere,
        reportDate: "2026-03-02",
        saleId: "b1",
        orderId: "b-o1",
        happenedAt: new Date("2026-03-02T15:00:00Z"),
        reportTz: "UTC",
        currency: "USD",
        actionType: "order",
        lineType: "product",
        quantity: 1,
        totalAmount: "1000",
        totalDiscountBeforeTaxes: "0",
        totalTax: "0",
        runId: randomUUID(),
      });
    });
    expect((await query({ metrics: ["revenue"] })).rows[0]?.values.revenue).toBe("80");
  });

  it("splits sales into gross, discounts and returns that add up to net", async () => {
    // Another workspace's discounted sale and its return, on its own shop, never reach these.
    const shopB = randomUUID();
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: B,
        id: shopB,
        brandId: otherBrand,
        provider: "shopify",
        externalAccountId: "b-shop-2",
        name: "b2",
      });
      const line = (saleId: string, actionType: string, amount: string, discount: string) => ({
        workspaceId: B,
        connectionId: shopB,
        reportDate: "2026-03-02",
        saleId,
        orderId: "b-o2",
        happenedAt: new Date("2026-03-02T15:00:00Z"),
        reportTz: "UTC",
        currency: "USD",
        actionType,
        lineType: "product",
        quantity: 1,
        totalAmount: amount,
        totalDiscountBeforeTaxes: discount,
        totalTax: "0",
        runId: randomUUID(),
      });
      await tx
        .insert(shopifySales)
        .values([line("b2", "order", "500", "100"), line("b3", "refund", "-200", "0")]);
    });
    const { rows } = await query({
      metrics: ["gross_sales", "discounts", "returns", "revenue"],
      to: "2026-03-04",
    });
    // Gross: 115 + 50 sold, plus 25 added by an edit. Discounts: the 15 off. Returns: -45, -50
    // and the $10 fee kept, plus the $10 refunded without a return.
    expect(rows[0]?.values).toEqual({
      gross_sales: "190",
      discounts: "-15",
      returns: "-95",
      revenue: "80",
    });
  });

  it("reads taxes, shipping, total sales and units from the same sales lines", async () => {
    // Workspace B's sales, landed by the tests above on its own shops, never reach these.
    const { rows } = await query({
      metrics: [
        "taxes",
        "shipping",
        "total_sales",
        "revenue",
        "units_sold",
        "units_returned",
        "net_units",
        "units_per_order",
      ],
      to: "2026-03-04",
    });
    expect(rows[0]?.values).toEqual({
      // 20 + 10 sold, -5 and -10 returned, -2 refunded, 5 on the edit.
      taxes: "18",
      shipping: "10",
      // Net sales, shipping and taxes; the $5 tip counts nowhere.
      total_sales: "108",
      revenue: "80",
      // Two lines sold and one added by an edit; two RETURN lines. Units leave only on a return:
      // the price update, and the "refund" line standing in for any other action type, carry a
      // quantity here and count as no unit returned. (On a real store a refund without a return
      // is a RETURN, so its units do count.)
      units_sold: "3",
      units_returned: "-2",
      net_units: "1",
      units_per_order: "1.5",
    });
    const byDay = await query({
      metrics: ["taxes", "units_sold"],
      granularity: "day",
      to: "2026-03-04",
    });
    expect(byDay.rows.map((r) => r.values)).toEqual([
      { taxes: "30", units_sold: "2" },
      { taxes: "-15", units_sold: "0" },
      { taxes: "3", units_sold: "1" },
    ]);
  });

  it("reports revenue and its rates on gross sales when asked", async () => {
    const gross = await query({ metrics: ["revenue", "aov"], revenueBasis: "gross" });
    expect(gross.rows[0]?.values).toEqual({ revenue: "190", aov: "95" });
    // Attributed revenue is the platform's own value: it has no basis to choose.
    await expect(
      query({ metrics: ["revenue"], revenueScope: "attributed", revenueBasis: "gross" }),
    ).rejects.toThrow(/whole-store revenue only/);
    await expect(query({ metrics: ["revenue"], revenueBasis: "list" as "net" })).rejects.toThrow(
      QueryError,
    );
  });

  it("counts every Shopify order, canceled included", async () => {
    const { rows } = await query({ metrics: ["orders"] });
    expect(rows[0]?.values.orders).toBe("2");
  });

  it("answers null with a warning for inputs that aren't bound yet", async () => {
    const { rows, warnings } = await query({
      metrics: ["leads", "cost_per_lead", "roas"],
      revenueScope: "attributed",
    });
    expect(rows[0]?.values).toEqual({ leads: null, cost_per_lead: null, roas: null });
    expect(
      warnings.flatMap((w) => (w.code === "unbound_metric" ? [`${w.metric}:${w.input}`] : [])),
    ).toEqual(["leads:leads", "cost_per_lead:leads", "roas:revenue"]);
  });

  it("counts as leads only the key events the brand chose, once each", async () => {
    const keyEvent = (date: string, channelGroup: string, eventName: string, n: string) => ({
      workspaceId: A,
      connectionId: conn.ga4,
      date,
      channelGroup,
      eventName,
      sourceTz: "America/New_York",
      keyEvents: n,
      runId: run,
    });
    await inA((tx) =>
      tx
        .insert(webKeyEventDaily)
        .values([
          keyEvent("2026-03-02", "Direct", "form_submit_quote", "3"),
          keyEvent("2026-03-02", "Organic Search", "form_submit_quote", "2"),
          keyEvent("2026-03-02", "Direct", "newsletter_sign_up", "40"),
          keyEvent("2026-03-02", "Paid Search", "call_click", "1"),
          keyEvent("2026-03-02", "Direct", "purchase", "9"),
        ]),
    );
    try {
      await inA((tx) => setLeadEvents(tx, brand, ["form_submit_quote", "call_click"]));
      const { rows, warnings } = await query({ metrics: ["leads", "cost_per_lead", "spend"] });
      const values = rows[0]?.values ?? {};
      expect(values.leads).toBe("6");
      expect(Number(values.cost_per_lead)).toBeCloseTo(Number(values.spend) / 6, 6);
      expect(warnings.filter((w) => w.code === "unbound_metric")).toEqual([]);
      // By day: a day GA4 reported (it has sessions) with no key events at all is 0, not missing;
      // a day with nothing from GA4 is no data.
      const days = await query({
        metrics: ["leads"],
        from: "2026-03-02",
        to: "2026-03-04",
        granularity: "day",
      });
      expect(days.rows.map((r) => r.values.leads)).toEqual(["6", "0", null]);
    } finally {
      await inA((tx) => setLeadEvents(tx, brand, []));
    }
    // With none chosen, leads has no source again and says why.
    const { warnings } = await query({ metrics: ["leads"] });
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: "unbound_metric", metric: "leads" }),
    );
  });

  it("reads an account's days as the brand's days, without a warning (ADR 0028)", async () => {
    // Meta's Berlin March 2 and Google's New York March 2 are both the brand's March 2.
    const { rows, warnings } = await query({
      metrics: ["impressions"],
      from: "2026-03-02",
      to: "2026-03-02",
      granularity: "day",
    });
    expect(rows.map((r) => r.values.impressions)).toEqual(["2000"]);
    expect(warnings).toEqual([]);
  });

  it("can't see another workspace's brand", async () => {
    await expect(query({ brandId: otherBrand, metrics: ["spend"] })).rejects.toThrow(QueryError);
  });

  it("refuses unknown metrics, bad dates and ranges too long", async () => {
    await expect(query({ metrics: ["nope"] })).rejects.toThrow(/unknown metric/);
    await expect(query({ metrics: ["spend"], from: "2026-02-30" })).rejects.toThrow(/not a date/);
    await expect(query({ metrics: ["spend"], from: "2026-03-09" })).rejects.toThrow(/after/);
    await expect(query({ metrics: ["spend"], from: "2020-01-01" })).rejects.toThrow(/at most/);
    await expect(
      query({ metrics: ["orders"], revenueScope: "store" as "whole_store" }),
    ).rejects.toThrow(/revenue scope/);
    await expect(query({ brandId: "abc", metrics: ["spend"] })).rejects.toThrow(QueryError);
  });
});
