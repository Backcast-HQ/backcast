// Conversion actions by the `ad.` dimensions (ADR 0035) against a real database: the detail
// actions by ad group and ad, Meta's device actions, Google's own conversions on each ad re-cut,
// a group, ad or device with spend and none of the action as 0, a platform the re-cut doesn't
// cover left out with one warning, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adDeviceDaily,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  brands,
  connect,
  connections,
  setPurchaseActions,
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
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const tiktok = randomUUID();
const linkedin = randomUUID();
const metaB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const day = "2026-03-02";

const fact = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  spend: string,
  conversions: string | null = null,
) => ({
  workspaceId,
  connectionId,
  date: day,
  campaignId,
  sourceTz: "America/New_York",
  currency: "USD",
  impressions: 1000,
  clicks: 10,
  spend,
  conversions,
  conversionsValue: conversions === null ? null : String(Number(conversions) * 10),
  runId: run,
});
const action = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  actionId: string,
  actionCategory: string,
  conversions: string,
) => ({
  workspaceId,
  connectionId,
  date: day,
  campaignId,
  actionId,
  actionCategory,
  sourceTz: "America/New_York",
  currency: "USD",
  conversions,
  conversionsValue: String(Number(conversions) * 10),
  runId: run,
});

describe.runIf(adminUrl)("conversion actions by ad dimensions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["ad_conversions"],
        from: day,
        to: day,
        granularity: "total",
        now,
        ...q,
      }),
    );
  const by = (r: Awaited<ReturnType<typeof query>>, dimension: string, metric: string) =>
    r.rows.map((x) => [x.dimensions?.[dimension] ?? null, x.values[metric]]);
  const leftOut = (r: Awaited<ReturnType<typeof query>>) =>
    r.warnings.flatMap((w) =>
      w.code === "not_by_dimension" ? [[w.metric, w.dimension, w.platform ?? null]] : [],
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ad_action_dimensions");
    c = connect(db.appUrl, { max: 2 });
    const link = (workspaceId: string, brandId: string, id: string, provider: string) => ({
      workspaceId,
      id,
      brandId,
      provider,
      externalAccountId: id,
      name: `${provider} account`,
    });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx
        .insert(connections)
        .values([
          link(A, brand, google, "google-ads"),
          link(A, brand, meta, "meta-ads"),
          link(A, brand, tiktok, "tiktok-ads"),
          link(A, brand, linkedin, "linkedin-ads"),
        ]);
      for (const t of [
        "ad_campaign_daily",
        "ad_conversion_action_daily",
        "ad_group_daily",
        "ad_daily",
        "ad_device_daily",
        "ad_keyword_daily",
        "ad_detail_action_daily",
        "ad_device_action_daily",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${`wh.${t}`}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Search" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
        { workspaceId: A, connectionId: tiktok, campaignId: "t1", name: "Spark" },
        { workspaceId: A, connectionId: linkedin, campaignId: "l1", name: "Sponsored" },
      ]);
      await tx
        .insert(adCampaignDaily)
        .values([
          fact(A, google, "g1", "100", "5"),
          fact(A, meta, "m1", "60"),
          fact(A, tiktok, "t1", "30"),
          fact(A, linkedin, "l1", "40"),
        ]);
      await tx.insert(adConversionActionDaily).values([
        // Google's all-conversions by action: never read for ad conversions.
        action(A, google, "g1", "g/101", "PURCHASE", "7"),
        action(A, meta, "m1", "omni_purchase", "PURCHASE", "4"),
        action(A, meta, "m1", "lead", "SUBMIT_LEAD_FORM", "2"),
        action(A, tiktok, "t1", "complete_payment", "PURCHASE", "3"),
        action(A, linkedin, "l1", "li/9", "SUBMIT_LEAD_FORM", "1"),
      ]);
      await tx.insert(adGroups).values([
        { workspaceId: A, connectionId: google, adGroupId: "ga", campaignId: "g1", name: "Shoes" },
        { workspaceId: A, connectionId: meta, adGroupId: "ma", campaignId: "m1", name: "Shoes" },
        { workspaceId: A, connectionId: meta, adGroupId: "mb", campaignId: "m1", name: "Boots" },
        { workspaceId: A, connectionId: tiktok, adGroupId: "ta", campaignId: "t1", name: "Shoes" },
      ]);
      await tx.insert(adGroupDaily).values([
        { ...fact(A, google, "g1", "100", "5"), adGroupId: "ga" },
        { ...fact(A, meta, "m1", "40"), adGroupId: "ma" },
        // Spend and no purchases: 0, not missing.
        { ...fact(A, meta, "m1", "20"), adGroupId: "mb" },
        { ...fact(A, tiktok, "t1", "30"), adGroupId: "ta" },
      ]);
      const ad = (connectionId: string, adId: string, campaignId: string, name: string) => ({
        workspaceId: A,
        connectionId,
        adId,
        campaignId,
        name,
        adType: "IMAGE",
        finalUrl: "https://shop.example/",
      });
      await tx
        .insert(ads)
        .values([
          { ...ad(meta, "m-ad1", "m1", "Spring video"), adGroupId: "ma" },
          { ...ad(meta, "m-ad2", "m1", "Static"), adGroupId: "mb" },
          { ...ad(tiktok, "t-ad1", "t1", "Spring video"), adGroupId: "ta" },
          ad(linkedin, "l-ad1", "l1", "Sponsored post"),
        ]);
      await tx.insert(adDaily).values([
        { ...fact(A, meta, "m1", "40"), adGroupId: "ma", adId: "m-ad1" },
        { ...fact(A, meta, "m1", "20"), adGroupId: "mb", adId: "m-ad2" },
        { ...fact(A, tiktok, "t1", "30"), adGroupId: "ta", adId: "t-ad1" },
        { ...fact(A, linkedin, "l1", "40"), adId: "l-ad1" },
      ]);
      await tx.insert(adDeviceDaily).values([
        { ...fact(A, google, "g1", "100", "5"), device: "MOBILE" },
        { ...fact(A, meta, "m1", "45"), device: "MOBILE" },
        { ...fact(A, meta, "m1", "15"), device: "DESKTOP" },
      ]);
      await tx.insert(adKeywords).values({
        workspaceId: A,
        connectionId: google,
        adGroupId: "ga",
        criterionId: "k1",
        campaignId: "g1",
        text: "running shoes",
        matchType: "PHRASE",
      });
      await tx
        .insert(adKeywordDaily)
        .values({ ...fact(A, google, "g1", "100", "5"), adGroupId: "ga", criterionId: "k1" });
      await tx.insert(adDetailActionDaily).values([
        // Google's by ad group, with no ad.
        { ...action(A, google, "g1", "g/101", "PURCHASE", "7"), adGroupId: "ga", adId: null },
        {
          ...action(A, meta, "m1", "omni_purchase", "PURCHASE", "4"),
          adGroupId: "ma",
          adId: "m-ad1",
        },
        {
          ...action(A, meta, "m1", "lead", "SUBMIT_LEAD_FORM", "2"),
          adGroupId: "ma",
          adId: "m-ad1",
        },
        {
          ...action(A, tiktok, "t1", "complete_payment", "PURCHASE", "3"),
          adGroupId: "ta",
          adId: "t-ad1",
        },
        // LinkedIn's by ad, with no group.
        {
          ...action(A, linkedin, "l1", "li/9", "SUBMIT_LEAD_FORM", "1"),
          adGroupId: null,
          adId: "l-ad1",
        },
      ]);
      await tx.insert(adDeviceActionDaily).values([
        { ...action(A, meta, "m1", "omni_purchase", "PURCHASE", "3"), device: "MOBILE" },
        { ...action(A, meta, "m1", "omni_purchase", "PURCHASE", "1"), device: "DESKTOP" },
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "beta", slug: "beta" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: brandB,
        name: "two",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(link(B, brandB, metaB, "meta-ads"));
      await tx.insert(adGroups).values({
        workspaceId: B,
        connectionId: metaB,
        adGroupId: "ma",
        campaignId: "m1",
        name: "Shoes",
      });
      await tx.insert(adGroupDaily).values({ ...fact(B, metaB, "m1", "90"), adGroupId: "ma" });
      await tx.insert(adDetailActionDaily).values({
        ...action(B, metaB, "m1", "omni_purchase", "PURCHASE", "50"),
        adGroupId: "ma",
        adId: "m-ad1",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits Google's conversions and Meta's and TikTok's purchases by ad group, 0 where none", async () => {
    const r = await query({
      metrics: ["ad_conversions", "ad_conversion_value"],
      groupBy: "ad.ad_group",
    });
    // Shoes: Google's own 5 (not its 7 all-conversions), Meta's 4 and TikTok's 3.
    expect(by(r, "ad.ad_group", "ad_conversions")).toEqual([
      ["Boots", "0"],
      ["Shoes", "12"],
    ]);
    expect(by(r, "ad.ad_group", "ad_conversion_value")).toEqual([
      ["Boots", "0"],
      ["Shoes", "120"],
    ]);
    // LinkedIn's leads aren't ad conversions: nothing of it is left out.
    expect(leftOut(r)).toEqual([]);
  });

  it("splits by ad and leaves out a platform with no ad groups, once", async () => {
    const byAd = await query({ metrics: ["ad_leads"], groupBy: "ad.ad" });
    expect(by(byAd, "ad.ad", "ad_leads")).toEqual([
      ["Sponsored post", "1"],
      ["Spring video", "2"],
      ["Static", "0"],
    ]);
    expect(byAd.warnings).toEqual([]);
    const byGroup = await query({ metrics: ["ad_leads"], groupBy: "ad.ad_group" });
    expect(by(byGroup, "ad.ad_group", "ad_leads")).toEqual([
      ["Boots", "0"],
      ["Shoes", "2"],
    ]);
    expect(leftOut(byGroup)).toEqual([["ad_leads", "ad.ad_group", "linkedin-ads"]]);
  });

  it("splits Meta's purchases by device from its device actions, without TikTok's", async () => {
    const r = await query({ groupBy: "ad.device" });
    // Google's 5 on mobile with Meta's 3; Meta's 1 on desktop.
    expect(by(r, "ad.device", "ad_conversions")).toEqual([
      ["DESKTOP", "1"],
      ["MOBILE", "8"],
    ]);
    expect(leftOut(r)).toEqual([["ad_conversions", "ad.device", "tiktok-ads"]]);
  });

  it("answers Google's conversions by keyword, leaving out the platforms with no keywords", async () => {
    const r = await query({ groupBy: "ad.keyword" });
    expect(by(r, "ad.keyword", "ad_conversions")).toEqual([["running shoes", "5"]]);
    expect(leftOut(r)).toEqual([
      ["ad_conversions", "ad.keyword", "meta-ads"],
      ["ad_conversions", "ad.keyword", "tiktok-ads"],
    ]);
    // An input only on platforms with no keywords can't split at all.
    const leads = await query({ metrics: ["ad_leads"], groupBy: "ad.keyword" });
    expect(leads.rows.every((x) => x.values.ad_leads === null)).toBe(true);
  });

  it("splits the brand's chosen purchase actions by ad group", async () => {
    await inA((tx) =>
      setPurchaseActions(tx, brand, [
        { connectionId: google, actionId: "g/101" },
        { connectionId: meta, actionId: "omni_purchase" },
      ]),
    );
    const r = await query({
      metrics: ["orders"],
      revenueScope: "attributed",
      groupBy: "ad.ad_group",
    });
    // Google's chosen action by ad group (7) and Meta's (4); Meta's Boots spent and bought none.
    expect(by(r, "ad.ad_group", "orders")).toEqual([
      ["Boots", "0"],
      ["Shoes", "11"],
    ]);
    expect(leftOut(r)).toEqual([]);
  });

  it("reads nothing of another workspace", async () => {
    const rows = await inA((tx) =>
      tx
        .select()
        .from(adDetailActionDaily)
        .where(sql`true`),
    );
    expect(rows.every((x) => x.workspaceId === A)).toBe(true);
    const r = await c.tenant.withWorkspace(B, (tx) =>
      queryMetrics(tx, {
        brandId: brandB,
        metrics: ["ad_conversions"],
        from: day,
        to: day,
        granularity: "total",
        groupBy: "ad.ad_group",
        now,
      }),
    );
    expect(by(r, "ad.ad_group", "ad_conversions")).toEqual([["Shoes", "50"]]);
  });
});
