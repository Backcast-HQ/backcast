// The ad platforms' own conversions, leads and Meta's actions (ADR 0032), against a real database:
// Google's headline conversions plus Meta's and TikTok's purchases with Google's re-cut never read,
// rates paired by platform, a day an account reported without the action 0, splits by campaign and
// platform, the overlap warning, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  brandLeadActions,
  brands,
  connect,
  connections,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const tiktok = randomUUID();
const linkedin = randomUUID();
const metaB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const campaign = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  date: string,
  spend: string,
  clicks: number,
  conversions: string | null = null,
  conversionsValue: string | null = null,
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId,
  sourceTz: tz,
  currency: "USD",
  impressions: clicks * 10,
  clicks,
  spend,
  conversions,
  conversionsValue,
  runId: run,
});
const action = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  actionId: string,
  actionCategory: string,
  conversions: string,
  conversionsValue = "0",
) => ({
  workspaceId,
  connectionId,
  date: "2026-03-02",
  campaignId,
  actionId,
  actionCategory,
  sourceTz: tz,
  currency: "USD",
  conversions,
  conversionsValue,
  runId: run,
});

describe.runIf(adminUrl)("ad conversions, leads and Meta's actions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["ad_conversions"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ad_metrics");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      for (const table of ["wh.ad_campaign_daily", "wh.ad_conversion_action_daily"]) {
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
          [google, "google-ads"],
          [meta, "meta-ads"],
          [tiktok, "tiktok-ads"],
          [linkedin, "linkedin-ads"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Search" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
        { workspaceId: A, connectionId: tiktok, campaignId: "t1", name: "Spark" },
        { workspaceId: A, connectionId: linkedin, campaignId: "l1", name: "Lead gen" },
      ]);
      await tx
        .insert(adCampaignDaily)
        .values([
          campaign(A, google, "g1", "2026-03-02", "100", 50, "4", "400"),
          campaign(A, google, "g1", "2026-03-03", "50", 25, "1", "100"),
          campaign(A, meta, "m1", "2026-03-02", "60", 30),
          campaign(A, meta, "m1", "2026-03-03", "20", 10),
          campaign(A, tiktok, "t1", "2026-03-02", "40", 20),
          campaign(A, linkedin, "l1", "2026-03-02", "80", 8),
        ]);
      await tx.insert(adConversionActionDaily).values([
        // Google's all-conversions by action: never read, or its conversions would count twice.
        action(A, google, "g1", "customers/1/conversionActions/1", "PURCHASE", "10", "900"),
        action(A, google, "g1", "customers/1/conversionActions/2", "SUBMIT_LEAD_FORM", "3"),
        action(A, meta, "m1", "omni_purchase", "PURCHASE", "2", "150"),
        // The same purchases under another type: stored as DEFAULT, never counted.
        action(A, meta, "m1", "purchase", "DEFAULT", "2", "150"),
        action(A, meta, "m1", "lead", "SUBMIT_LEAD_FORM", "5"),
        action(A, meta, "m1", "link_click", "DEFAULT", "20"),
        action(A, meta, "m1", "post_engagement", "DEFAULT", "40"),
        action(A, meta, "m1", "schedule_total", "DEFAULT", "3"),
        action(A, tiktok, "t1", "complete_payment", "PURCHASE", "1", "60"),
        // TikTok's optimization events, many of them purchases: never counted.
        action(A, tiktok, "t1", "conversion", "DEFAULT", "6"),
        action(A, linkedin, "l1", "one_click_leads", "SUBMIT_LEAD_FORM", "2"),
      ]);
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
        id: metaB,
        brandId: brandB,
        provider: "meta-ads",
        externalAccountId: metaB,
        name: "meta-ads account",
      });
      await tx.insert(adCampaignDaily).values(campaign(B, metaB, "m1", "2026-03-02", "9", 3));
      await tx
        .insert(adConversionActionDaily)
        .values([
          action(B, metaB, "m1", "omni_purchase", "PURCHASE", "7", "70"),
          action(B, metaB, "m1", "link_click", "DEFAULT", "9"),
        ]);
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("adds Google's conversions to Meta's and TikTok's purchases, rates paired by platform", async () => {
    const result = await query({
      metrics: [
        "ad_conversions",
        "ad_conversion_value",
        "cost_per_ad_conversion",
        "ad_conversion_rate",
        "ad_roas",
      ],
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      {
        ad_conversions: "8", // 5 + 2 + 1
        ad_conversion_value: "710", // 500 + 150 + 60
        // 270 of Google's, Meta's and TikTok's spend, never LinkedIn's 80.
        cost_per_ad_conversion: "33.75",
        ad_conversion_rate: "5.925925925925925925925925925925926", // 8 / 135 clicks
        ad_roas: "2.62962962962962962962962962962963", // 710 / 270
      },
    ]);
    expect(result.warnings).toContainEqual({
      code: "attribution_overlap",
      metric: "ad_conversions",
      providers: ["google-ads", "meta-ads", "tiktok-ads"],
    });
  });

  it("counts lead form actions on Meta and LinkedIn, never Google's by category", async () => {
    const result = await query({ metrics: ["ad_leads", "cost_per_ad_lead"] });
    expect(result.rows.map((r) => r.values)).toEqual([
      // 7 leads over Meta's 80 and LinkedIn's 80 of spend.
      { ad_leads: "7", cost_per_ad_lead: "22.85714285714285714285714285714286" },
    ]);
    // LinkedIn's leads are its own form fills, which no other platform can claim.
    expect(result.warnings.filter((w) => w.code === "attribution_overlap")).toEqual([]);
  });

  it("adds the brand's chosen Google lead actions, paired with Google's spend", async () => {
    const chosen = { workspaceId: A, brandId: brand, connectionId: google };
    // A second Google account with no lead actions chosen: its spend is no part of the cost.
    const google2 = randomUUID();
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: A,
        id: google2,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: google2,
        name: "second google-ads account",
      });
      await tx.insert(adCampaignDaily).values(campaign(A, google2, "g2", "2026-03-02", "1000", 9));
      await tx
        .insert(brandLeadActions)
        .values({ ...chosen, actionId: "customers/1/conversionActions/2" });
    });
    try {
      const result = await query({ metrics: ["ad_leads", "cost_per_ad_lead"] });
      expect(result.rows.map((r) => r.values)).toEqual([
        // 7 + Google's 3, over Meta's, LinkedIn's and now Google's 150 of spend.
        { ad_leads: "10", cost_per_ad_lead: "31" },
      ]);
      expect(result.warnings).toContainEqual({
        code: "attribution_overlap",
        metric: "ad_leads",
        providers: ["google-ads", "meta-ads"],
      });
      // Google reported the 3rd without the chosen action: 0 there, not no data.
      const search = await query({
        metrics: ["ad_leads"],
        filter: { dimension: "campaign_name", values: ["Search"] },
        granularity: "day",
      });
      expect(search.rows.map((r) => r.values.ad_leads)).toEqual(["3", "0"]);
      // Another workspace's brand reads none of it: its Meta account reported no leads, so 0.
      const other = await query({ metrics: ["ad_leads"] }, B, brandB);
      expect(other.rows.map((r) => r.values)).toEqual([{ ad_leads: "0" }]);
    } finally {
      await c.tenant.withWorkspace(A, async (tx) => {
        await tx.delete(brandLeadActions);
        await tx.delete(adCampaignDaily).where(inArray(adCampaignDaily.connectionId, [google2]));
        await tx.delete(connections).where(inArray(connections.id, [google2]));
      });
    }
  });

  it("warns of overlap only where one row adds up more than one platform's claims", async () => {
    const byPlatform = await query({ metrics: ["ad_conversions"], groupBy: "platform" });
    expect(byPlatform.warnings.filter((w) => w.code === "attribution_overlap")).toEqual([]);
    const filtered = await query({
      metrics: ["ad_conversions"],
      filter: { dimension: "platform", values: ["meta-ads"] },
    });
    expect(filtered.rows.map((r) => r.values)).toEqual([{ ad_conversions: "2" }]);
    expect(filtered.warnings.filter((w) => w.code === "attribution_overlap")).toEqual([]);
  });

  it("filtered to a campaign, has no data from platforms that don't report it", async () => {
    const leadGen = await query({
      metrics: ["ad_conversions", "ad_leads"],
      filter: { dimension: "campaign_name", values: ["Lead gen"] },
    });
    expect(leadGen.rows.map((r) => r.values)).toEqual([{ ad_conversions: null, ad_leads: "2" }]);
    // Asked alone, nothing of LinkedIn's is read: still no data, not Google's days as 0.
    const alone = await query({
      metrics: ["ad_conversions"],
      filter: { dimension: "campaign_name", values: ["Lead gen"] },
      granularity: "day",
    });
    expect(alone.rows.map((r) => r.values.ad_conversions)).toEqual([null, null]);
    // Meta reported the 3rd without conversions: 0 there, from Meta's own campaign.
    const prospecting = await query({
      metrics: ["ad_conversions"],
      filter: { dimension: "campaign_name", values: ["Prospecting"] },
      granularity: "day",
    });
    expect(prospecting.rows.map((r) => [r.from, r.values.ad_conversions])).toEqual([
      ["2026-03-02", "2"],
      ["2026-03-03", "0"],
    ]);
  });

  it("gives a campaign no 0s from another account's days, for spend too", async () => {
    const result = await query({
      metrics: ["spend"],
      groupBy: "campaign_name",
      granularity: "day",
    });
    const leadGen = result.rows.filter((r) => r.dimensions?.campaign_name === "Lead gen");
    // LinkedIn reported only the 2nd: the 3rd, which Google and Meta reported, is no data.
    expect(leadGen.map((r) => [r.from, r.values.spend])).toEqual([
      ["2026-03-02", "80"],
      ["2026-03-03", null],
    ]);
  });

  it("waits only for the streams of the platforms it reads", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(syncState).values([
        // Google's actions stream feeds nothing here: its re-cut is never read.
        {
          workspaceId: A,
          connectionId: google,
          stream: "conversion_action_daily",
          completeThrough: "2026-03-01",
        },
        {
          workspaceId: A,
          connectionId: linkedin,
          stream: "campaign_actions_daily",
          completeThrough: "2026-03-01",
        },
      ]),
    );
    try {
      const conversions = await query({ metrics: ["ad_conversions", "link_clicks"] });
      expect(conversions.completeThrough).toBe("2026-03-03");
      expect(conversions.warnings.filter((w) => w.code === "sync_behind")).toEqual([]);
      // LinkedIn's leads are read from that stream, so they wait for it.
      const leads = await query({ metrics: ["ad_leads"] });
      expect(leads.completeThrough).toBe("2026-03-01");
    } finally {
      await c.tenant.withWorkspace(A, (tx) =>
        tx.delete(syncState).where(inArray(syncState.connectionId, [google, linkedin])),
      );
    }
  });

  it("reads Meta's actions by id, a day Meta reported without them 0", async () => {
    const metrics = ["link_clicks", "post_engagements", "appointments"];
    const byDay = await query({ metrics, granularity: "day" });
    expect(byDay.rows.map((r) => [r.from, r.values])).toEqual([
      ["2026-03-02", { link_clicks: "20", post_engagements: "40", appointments: "3" }],
      ["2026-03-03", { link_clicks: "0", post_engagements: "0", appointments: "0" }],
    ]);
    expect(byDay.warnings.filter((w) => w.code === "attribution_overlap")).toEqual([]);
  });

  it("splits by campaign and platform, no data for a platform that doesn't report it", async () => {
    const byCampaign = await query({
      metrics: ["ad_conversions", "ad_leads"],
      groupBy: "campaign_name",
    });
    expect(byCampaign.rows.map((r) => [r.dimensions?.campaign_name, r.values])).toEqual([
      ["Lead gen", { ad_conversions: null, ad_leads: "2" }],
      ["Prospecting", { ad_conversions: "2", ad_leads: "5" }],
      ["Search", { ad_conversions: "5", ad_leads: null }],
      ["Spark", { ad_conversions: "1", ad_leads: null }],
    ]);
    const byPlatform = await query({
      metrics: ["ad_conversions", "cost_per_ad_conversion"],
      groupBy: "platform",
    });
    expect(byPlatform.rows.map((r) => [r.dimensions?.platform, r.values])).toEqual([
      // LinkedIn reports no conversions, so it has no row at all, not a row of 0.
      ["google-ads", { ad_conversions: "5", cost_per_ad_conversion: "30" }],
      ["meta-ads", { ad_conversions: "2", cost_per_ad_conversion: "40" }],
      ["tiktok-ads", { ad_conversions: "1", cost_per_ad_conversion: "40" }],
    ]);
  });

  it("keeps each workspace to its own rows", async () => {
    const mine = await query(
      { metrics: ["ad_conversions", "cost_per_ad_conversion", "link_clicks"] },
      B,
      brandB,
    );
    expect(mine.rows.map((r) => r.values)).toEqual([
      {
        ad_conversions: "7",
        cost_per_ad_conversion: "1.285714285714285714285714285714286",
        link_clicks: "9",
      },
    ]);
    for (const metrics of [["ad_conversions"], ["ad_leads"], ["appointments"]]) {
      await expect(query({ metrics }, B, brand)).rejects.toThrow(/not found/);
    }
    await c.tenant.withWorkspace(B, async (tx) => {
      const rows = await tx
        .select({ id: adConversionActionDaily.connectionId })
        .from(adConversionActionDaily)
        .where(inArray(adConversionActionDaily.connectionId, [google, meta, tiktok, linkedin]));
      expect(rows).toEqual([]);
    });
  });
});
