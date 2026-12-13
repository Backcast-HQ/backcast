// TikTok Ads detail below the campaign (ADR 0035): ad groups, ads, conversions by ad, and the
// 25%, 50% and 75% watch counts, mapped and loaded.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adDaily,
  adDetailActionDaily,
  adGroupDaily,
  adGroups,
  ads,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };
const delivery = { impressions: 2000, clicks: 25, spend: "15.5", currency: "USD" };
const video = {
  videoPlays: 120,
  videoWatched2s: 60,
  videoWatched6s: 30,
  videoViewsP25: 60,
  videoViewsP50: 30,
  videoViewsP75: 20,
  videoViewsP100: 12,
};
const campaign = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "180",
  campaignName: "Demo Video",
  objective: "VIDEO_VIEWS",
  ...delivery,
  ...video,
  likes: 1,
  comments: 0,
  shares: 0,
  follows: 0,
  ...over,
});
const adGroup = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "180",
  adGroupId: "181",
  adGroupName: "Demo Ad Group",
  ...delivery,
  ...video,
  ...over,
});
const ad = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "180",
  adGroupId: "181",
  adId: "182",
  adName: "Demo Video Ad",
  adStatus: "ENABLE",
  adType: "SINGLE_VIDEO",
  finalUrl: "https://shop.example.com/products/demo",
  ...delivery,
  ...video,
  ...over,
});
const action = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "180",
  adGroupId: "181",
  adId: "182",
  actionType: "complete_payment",
  conversions: "2",
  conversionsValue: "88.4",
  currency: "USD",
  ...over,
});

const mapOne = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx)[0];

describe("TikTok Ads detail mappings", () => {
  it("lands every watch depth on the campaign, and none on rows landed before them", () => {
    expect(mapOne(mappings.tiktokCampaignReport, campaign())).toMatchObject({
      videoViews: 120,
      videoViews2s: 60,
      videoViews6s: 30,
      videoP25: "60",
      videoP75: "20",
      videoP100: "12",
    });
    const { videoViewsP25: _a, videoViewsP50: _b, videoViewsP75: _c, ...older } = campaign();
    expect(mapOne(mappings.tiktokCampaignReport, older)).toMatchObject({
      videoP25: null,
      videoP100: "12",
    });
  });

  it("classifies conversions by ad as the campaign's are", () => {
    expect(mapOne(mappings.tiktokAdActions, action())).toMatchObject({
      adGroupId: "181",
      adId: "182",
      actionCategory: "PURCHASE",
    });
    expect(mapOne(mappings.tiktokAdActions, action({ actionType: "conversion" }))).toMatchObject({
      actionCategory: "DEFAULT",
    });
  });

  it("leaves video null on image and carousel ads, whatever TikTok sent", () => {
    expect(mapOne(mappings.tiktokAds, ad({ adType: "SINGLE_IMAGE" }))).toMatchObject({
      videoViews: null,
      videoP25: null,
      videoP100: null,
    });
    expect(mapOne(mappings.tiktokAds, ad({ adType: "CAROUSEL_ADS" }))).toMatchObject({
      videoViews: null,
    });
    expect(mapOne(mappings.tiktokAds, ad())).toMatchObject({ videoViews: 120, videoP100: "12" });
  });

  it("names an ad group TikTok can't resolve by its id", () => {
    const [name] =
      mappings.tiktokAdGroups.dimension?.map(
        mappings.tiktokAdGroupReportDaily.parse(adGroup({ adGroupName: "" })),
        ctx,
      ) ?? [];
    expect(name).toMatchObject({ name: "TikTok ad group 181" });
  });
});

describe.runIf(adminUrl)("TikTok Ads detail mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const land = async (ws: string, conn: string, stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("tiktok-ads", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_tiktok_detail");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "tiktok-ads",
          externalAccountId: `${slug}-tiktok`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the campaign's quartiles", async () => {
    await land(A, connA, "campaign_report_daily", ["campaignId"], [campaign()]);
    const [row] = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adCampaignDaily));
    expect(row).toMatchObject({ videoViews: 120, videoP25: "60.000000", videoP100: "12.000000" });
  });

  it("loads ad groups, ads and conversions by ad, each workspace to itself", async () => {
    for (const [ws, conn, suffix] of [
      [A, connA, "alpha"],
      [B, connB, "bravo"],
    ] as const) {
      await land(
        ws,
        conn,
        "ad_group_report_daily",
        ["campaignId", "adGroupId"],
        [adGroup({ adGroupName: `Group ${suffix}` })],
      );
      await land(
        ws,
        conn,
        "ad_report_daily",
        ["campaignId", "adGroupId", "adId"],
        [
          ad({ adName: `Ad ${suffix}` }),
          ad({ adId: "183", adName: "Ad 183", adType: undefined, finalUrl: undefined }),
        ],
      );
      await land(
        ws,
        conn,
        "ad_actions_daily",
        ["campaignId", "adGroupId", "adId", "actionType"],
        [action({ conversions: suffix === "alpha" ? "2" : "7" })],
      );
    }
    for (const [ws, suffix, conversions] of [
      [A, "alpha", "2.000000"],
      [B, "bravo", "7.000000"],
    ] as const) {
      const groups = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroups));
      expect(groups.map((g) => g.name)).toEqual([`Group ${suffix}`]);
      const facts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroupDaily));
      expect(facts).toEqual([
        expect.objectContaining({ spend: "15.500000", videoViews: 120, videoViews6s: 30 }),
      ]);
      const named = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(ads));
      expect(named.map((n) => [n.name, n.adType, n.finalUrl]).sort()).toEqual([
        ["Ad 183", null, null],
        [`Ad ${suffix}`, "SINGLE_VIDEO", "https://shop.example.com/products/demo"],
      ]);
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDaily))).toHaveLength(2);
      const acts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDetailActionDaily));
      expect(acts).toEqual([
        expect.objectContaining({ adId: "182", actionCategory: "PURCHASE", conversions }),
      ]);
    }
  });
});
