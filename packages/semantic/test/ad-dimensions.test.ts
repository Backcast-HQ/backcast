// The `ad.` dimensions (ADR 0035) against a real database: each query reads the coarsest re-cut
// with every dimension it asks for, never with the totals; names from the names tables, merged
// where they match; platforms a re-cut doesn't cover left out with a warning naming them; paired
// rates paired on the re-cut; folded search terms left out; and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adDaily,
  adDeviceDaily,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  adSearchShareDaily,
  adSearchTermDaily,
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
const day = "2026-03-02";

const fact = (connectionId: string, campaignId: string, spend: string, impressions: number) => ({
  workspaceId: A,
  connectionId,
  date: day,
  campaignId,
  sourceTz: "America/New_York",
  currency: "USD",
  impressions,
  clicks: impressions / 100,
  spend,
  runId: run,
});

describe.runIf(adminUrl)("queries by ad dimensions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: day,
        to: day,
        granularity: "total",
        now,
        ...q,
      }),
    );
  const by = (r: Awaited<ReturnType<typeof query>>, dimension: string, metric = "spend") =>
    r.rows.map((x) => [x.dimensions?.[dimension] ?? null, x.values[metric]]);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ad_dimensions");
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
      for (const t of [
        "ad_campaign_daily",
        "ad_group_daily",
        "ad_daily",
        "ad_device_daily",
        "ad_keyword_daily",
        "ad_search_term_daily",
        "ad_search_share_daily",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${`wh.${t}`}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Search" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
        {
          workspaceId: A,
          connectionId: linkedin,
          campaignId: "l1",
          name: "Sponsored",
          campaignGroup: "Q1 launch",
        },
      ]);
      await tx.insert(adCampaignDaily).values([
        { ...fact(google, "g1", "100", 10000), videoViews: null },
        { ...fact(meta, "m1", "60", 6000), videoViews: 300 },
        { ...fact(linkedin, "l1", "40", 2000), videoViews: 100 },
      ]);
      await tx.insert(adGroups).values([
        { workspaceId: A, connectionId: google, adGroupId: "ga", campaignId: "g1", name: "Shoes" },
        { workspaceId: A, connectionId: google, adGroupId: "gb", campaignId: "g1", name: "Boots" },
        // Meta's ad set shares a name with a Google ad group: one row.
        { workspaceId: A, connectionId: meta, adGroupId: "ma", campaignId: "m1", name: "Shoes" },
      ]);
      await tx.insert(adGroupDaily).values([
        { ...fact(google, "g1", "70", 7000), adGroupId: "ga" },
        { ...fact(google, "g1", "30", 3000), adGroupId: "gb" },
        { ...fact(meta, "m1", "60", 6000), adGroupId: "ma", videoViews: 300 },
      ]);
      await tx.insert(ads).values([
        {
          workspaceId: A,
          connectionId: meta,
          adId: "m-ad1",
          campaignId: "m1",
          adGroupId: "ma",
          name: "Spring video",
          adType: "VIDEO",
          finalUrl: "https://shop.example/spring",
        },
        {
          workspaceId: A,
          connectionId: linkedin,
          adId: "l-ad1",
          campaignId: "l1",
          name: "Spring video",
          adType: "VIDEO",
          finalUrl: "https://shop.example/spring",
        },
      ]);
      await tx.insert(adDaily).values([
        { ...fact(meta, "m1", "60", 6000), adGroupId: "ma", adId: "m-ad1", videoViews: 300 },
        { ...fact(linkedin, "l1", "40", 2000), adId: "l-ad1", videoViews: 100 },
      ]);
      await tx.insert(adDeviceDaily).values([
        { ...fact(google, "g1", "80", 8000), device: "MOBILE" },
        { ...fact(google, "g1", "20", 2000), device: "DESKTOP" },
        { ...fact(meta, "m1", "60", 6000), device: "MOBILE", videoViews: 300 },
      ]);
      await tx.insert(adKeywords).values([
        {
          workspaceId: A,
          connectionId: google,
          adGroupId: "ga",
          criterionId: "k1",
          campaignId: "g1",
          text: "running shoes",
          matchType: "PHRASE",
        },
      ]);
      await tx
        .insert(adKeywordDaily)
        .values([{ ...fact(google, "g1", "70", 7000), adGroupId: "ga", criterionId: "k1" }]);
      await tx.insert(adSearchTermDaily).values([
        {
          ...fact(google, "g1", "50", 5000),
          adGroupId: "ga",
          searchTerm: "red running shoes",
          matchType: "NEAR_PHRASE",
          folded: false,
        },
        {
          ...fact(google, "g1", "20", 2000),
          adGroupId: "ga",
          searchTerm: "(other)",
          matchType: null,
          folded: true,
        },
      ]);
    });
  });

  it("splits search impression share by ad group from Google's ad group rows", async () => {
    await inA((tx) =>
      tx.insert(adSearchShareDaily).values(
        [
          [null, 500, "1000"],
          ["ga", 300, "500"],
          // An ad group Google reported only as under 10% on the next day.
          ["gb", 200, "500"],
        ].map(([adGroupId, impressions, eligible]) => ({
          workspaceId: A,
          connectionId: google,
          date: day,
          campaignId: "g1",
          adGroupId: adGroupId as string | null,
          sourceTz: "America/New_York",
          impressions: impressions as number,
          eligibleImpressions: eligible as string,
          lostBudgetImpressions: "0",
          lostRankImpressions: "0",
          capped: false,
          runId: run,
        })),
      ),
    );
    const total = await query({ metrics: ["search_impression_share"] });
    expect(total.rows[0]?.values.search_impression_share).toBe("50");
    const r = await query({ metrics: ["search_impression_share"], groupBy: "ad.ad_group" });
    expect(by(r, "ad.ad_group", "search_impression_share")).toEqual([
      ["Boots", "40"],
      ["Shoes", "60"],
    ]);
    // Meta and LinkedIn never report search share: nothing of theirs is left out.
    expect(r.warnings).toEqual([]);
    await inA((tx) =>
      tx.insert(adSearchShareDaily).values({
        workspaceId: A,
        connectionId: google,
        date: "2026-03-03",
        campaignId: "g1",
        adGroupId: "gb",
        sourceTz: "America/New_York",
        impressions: 10,
        eligibleImpressions: "100.1",
        lostBudgetImpressions: "0",
        lostRankImpressions: "0",
        capped: true,
        runId: run,
      }),
    );
    const range = { to: "2026-03-03", metrics: ["search_impression_share"] };
    // A capped ad group day warns by ad group, not on the campaign totals that don't read it.
    const byGroup = await query({ ...range, groupBy: "ad.ad_group" });
    expect(byGroup.warnings).toEqual([
      { code: "approximate_bound", metric: "search_impression_share" },
    ]);
    expect((await query(range)).warnings).toEqual([]);
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits by ad group from the ad group re-cut, merging names, and leaves LinkedIn out", async () => {
    const r = await query({ groupBy: "ad.ad_group" });
    expect(by(r, "ad.ad_group")).toEqual([
      ["Boots", "30"],
      ["Shoes", "130"],
    ]);
    expect(r.warnings).toEqual([
      {
        code: "not_by_dimension",
        metric: "spend",
        input: "spend",
        dimension: "ad.ad_group",
        platform: "linkedin-ads",
      },
    ]);
  });

  it("leaves LinkedIn out of ad group with ad, and names no platform a filter removed", async () => {
    const r = await query({
      groupBy: "ad.ad",
      filter: { dimension: "ad.ad_group", values: [null, "Shoes"] },
    });
    // Meta's ad in its ad set; LinkedIn's ad has no group and isn't folded into "(not set)".
    expect(by(r, "ad.ad")).toEqual([["Spring video", "60"]]);
    expect(r.warnings.map((w) => (w.code === "not_by_dimension" ? w.platform : w.code))).toEqual([
      "linkedin-ads",
    ]);
    const googleOnly = await query({
      groupBy: "ad.ad_group",
      filter: { dimension: "platform", values: ["google-ads"] },
    });
    expect(googleOnly.warnings).toEqual([]);
  });

  it("splits by ad, format and landing page from the ad re-cut", async () => {
    const r = await query({
      groupBy: "ad.landing_page",
      filter: { dimension: "ad.ad_type", values: ["VIDEO"] },
    });
    expect(by(r, "ad.landing_page")).toEqual([["https://shop.example/spring", "100"]]);
    // Every platform here has ads: none is left out (Google's just have no rows in this fixture).
    expect(r.warnings).toEqual([]);
  });

  it("splits by device, keyword and search term, and never by device and term together", async () => {
    expect(by(await query({ groupBy: "ad.device" }), "ad.device")).toEqual([
      ["DESKTOP", "20"],
      ["MOBILE", "140"],
    ]);
    const kw = await query({
      groupBy: "ad.keyword",
      filter: { dimension: "ad.match_type", values: ["PHRASE"] },
    });
    expect(by(kw, "ad.keyword")).toEqual([["running shoes", "70"]]);
    // The folded row is no term: left out, so terms add up to less than the total.
    expect(by(await query({ groupBy: "ad.search_term" }), "ad.search_term")).toEqual([
      ["red running shoes", "50"],
    ]);
    const both = await query({
      groupBy: "ad.device",
      filter: { dimension: "ad.search_term", values: ["red running shoes"] },
    });
    expect(both.rows.every((x) => x.values.spend === null)).toBe(true);
    expect(both.warnings.map((w) => w.code)).toContain("not_by_dimension");
  });

  it("splits by LinkedIn's campaign group from the totals", async () => {
    expect(by(await query({ groupBy: "ad.campaign_group" }), "ad.campaign_group")).toEqual([
      ["Q1 launch", "40"],
      [null, "160"],
    ]);
  });

  it("pairs a rate's parts on the re-cut", async () => {
    const r = await query({ metrics: ["cost_per_video_view"], groupBy: "ad.ad" });
    // Meta's 60 over 300 views and LinkedIn's 40 over 100: one ad name, 100 over 400.
    expect(by(r, "ad.ad", "cost_per_video_view")).toEqual([["Spring video", "0.25"]]);
  });

  it("reads nothing of another workspace", async () => {
    const rows = await c.tenant.withWorkspace(B, (tx) =>
      tx
        .select()
        .from(adGroupDaily)
        .where(sql`true`),
    );
    expect(rows).toEqual([]);
  });
});
