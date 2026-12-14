// The ad metrics below the campaign (ADR 0035) against a real database: Google's own conversion
// columns and video depth read only rows that report them, paired rates pair on those rows, and
// search impression share is a ratio of Google's counts from the campaigns' own rows, with a
// warning when Google reported only a bound; and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adConversionActionDaily,
  adSearchShareDaily,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const linkedin = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const base = (connectionId: string, campaignId: string, date: string) => ({
  workspaceId: A,
  connectionId,
  date,
  campaignId,
  sourceTz: "America/New_York",
  currency: "USD",
  runId: run,
});

const share = (
  date: string,
  adGroupId: string | null,
  impressions: number,
  eligible: string,
  capped = false,
) => ({
  workspaceId: A,
  connectionId: google,
  date,
  campaignId: "g1",
  adGroupId,
  sourceTz: "America/New_York",
  impressions,
  eligibleImpressions: eligible,
  lostBudgetImpressions: "100",
  lostRankImpressions: "300",
  capped,
  runId: run,
});

describe.runIf(adminUrl)("ad metrics below the campaign", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: [],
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
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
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
      for (const table of [
        "ad_campaign_daily",
        "ad_search_share_daily",
        "ad_conversion_action_daily",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${`wh.${table}`}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(adCampaignDaily).values([
        {
          ...base(google, "g1", "2026-03-02"),
          impressions: 1000,
          clicks: 10,
          spend: "50",
          videoViews: 200,
          videoThruplays: null,
          videoP100: "40.5",
          allConversions: "3.5",
          allConversionsValue: "120",
          viewThroughConversions: 2,
        },
        // Meta: no Google columns, its own ThruPlays.
        {
          ...base(meta, "m1", "2026-03-02"),
          impressions: 3000,
          clicks: 30,
          spend: "90",
          videoViews: 600,
          videoThruplays: 300,
          videoP100: "100",
        },
        // Meta reported 03-03 with no video at all: it pairs nothing.
        { ...base(meta, "m2", "2026-03-03"), impressions: 5000, clicks: 50, spend: "100" },
        // LinkedIn's landing page clicks, in its own column; 03-03 landed without it.
        {
          ...base(linkedin, "l1", "2026-03-02"),
          impressions: 400,
          clicks: 9,
          spend: "30",
          linkClicks: 7,
        },
        { ...base(linkedin, "l1", "2026-03-03"), impressions: 300, clicks: 4, spend: "20" },
      ]);
      await tx.insert(adConversionActionDaily).values({
        ...base(meta, "m1", "2026-03-02"),
        actionId: "link_click",
        actionCategory: "DEFAULT",
        conversions: "20",
        conversionsValue: "0",
      });
      await tx.insert(adSearchShareDaily).values([
        share("2026-03-02", null, 300, "1000"),
        share("2026-03-02", "ag1", 200, "600"), // a re-cut of the campaign row: never summed
        share("2026-03-03", null, 100, "1000"),
        share("2026-03-04", null, 50, "1000", true), // Google gave a bound: under 10%
      ]);
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads Google's conversion columns only where reported", async () => {
    const r = await query({
      metrics: ["all_conversions", "all_conversion_value", "view_through_conversions"],
    });
    expect(r.rows[0]?.values).toEqual({
      all_conversions: "3.5",
      all_conversion_value: "120",
      view_through_conversions: "2",
    });
    // Meta reports none: no data, not 0.
    const metaOnly = await query({
      metrics: ["all_conversions"],
      filter: { dimension: "platform", values: ["meta-ads"] },
    });
    expect(metaOnly.rows[0]?.values.all_conversions).toBeNull();
  });

  it("pairs the video rates on the rows that report them", async () => {
    const r = await query({
      metrics: [
        "video_completions",
        "video_view_rate",
        "video_completion_rate",
        "cost_per_thruplay",
      ],
    });
    expect(r.rows[0]?.values).toEqual({
      video_completions: "140.5",
      // 800 views over the 4,000 impressions of the rows with views, not Meta's 03-03 5,000 too.
      video_view_rate: "20",
      video_completion_rate: "3.5125", // 140.5 / 4000 * 100
      cost_per_thruplay: "0.3", // Meta's 90 spend over its 300 ThruPlays; Google reports none
    });
  });

  it("is a ratio of Google's counts from the campaign rows, approximate", async () => {
    const r = await query({
      metrics: ["search_impression_share", "search_lost_is_budget", "search_lost_is_rank"],
    });
    expect(r.rows[0]?.values).toEqual({
      search_impression_share: "20", // 400 / 2000 * 100, the ad group row left out
      search_lost_is_budget: "10",
      search_lost_is_rank: "30",
    });
    expect(r.warnings).toEqual([]);
    const byCampaign = await query({
      metrics: ["search_impression_share"],
      groupBy: "campaign_name",
    });
    expect(byCampaign.rows.map((x) => x.values.search_impression_share)).toEqual(["20"]);
  });

  it("warns when Google reported only a bound on a day in range", async () => {
    const r = await query({ metrics: ["search_impression_share", "spend"], to: "2026-03-04" });
    expect(r.warnings).toEqual([{ code: "approximate_bound", metric: "search_impression_share" }]);
    const before = await query({ metrics: ["search_impression_share"] });
    expect(before.warnings).toEqual([]);
  });

  it("adds LinkedIn's link clicks column to Meta's link_click action", async () => {
    const r = await query({ metrics: ["link_clicks"], granularity: "day" });
    expect(r.rows.map((x) => x.values.link_clicks)).toEqual(["27", "0"]);
    const linkedinOnly = await query({
      metrics: ["link_clicks"],
      granularity: "day",
      filter: { dimension: "platform", values: ["linkedin-ads"] },
    });
    // A LinkedIn day without the column is no data, not 0.
    expect(linkedinOnly.rows.map((x) => x.values.link_clicks)).toEqual(["7", null]);
    const googleOnly = await query({
      metrics: ["link_clicks"],
      filter: { dimension: "platform", values: ["google-ads"] },
    });
    expect(googleOnly.rows[0]?.values.link_clicks).toBeNull();
  });

  it("reads nothing of another workspace", async () => {
    const rows = await c.tenant.withWorkspace(B, (tx) =>
      tx
        .select()
        .from(adSearchShareDaily)
        .where(sql`true`),
    );
    expect(rows).toEqual([]);
  });
});
