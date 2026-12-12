// Google Ads detail below the campaign (ADR 0035): campaign counts, ad and asset groups, ads and
// devices, mapped and loaded.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adDaily,
  adDeviceDaily,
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Chicago" };
const core = {
  impressions: 4000,
  clicks: 12,
  costMicros: "25000000",
  conversions: "1.5",
  conversionsValue: "30",
  allConversions: "2.5",
  allConversionsValue: "45.5",
  currency: "USD",
};
const video = {
  videoViews: 900,
  videoP25Rate: "0.6",
  videoP50Rate: "0.4125",
  videoP75Rate: "0.3",
  videoP100Rate: "0.2134",
};
const campaign = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  campaignName: "Demo Video",
  channelType: "VIDEO",
  ...core,
  viewThroughConversions: 3,
  cartRevenueMicros: "120500000",
  engagements: 31,
  ...video,
  ...over,
});
const adGroup = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  channelType: "VIDEO",
  adGroupId: "401",
  adGroupName: "Demo Ad Group",
  adGroupStatus: "ENABLED",
  adGroupType: "VIDEO_RESPONSIVE",
  ...core,
  ...video,
  ...over,
});
const ad = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  channelType: "SEARCH",
  adGroupId: "401",
  adId: "601",
  adName: "Demo Headline",
  adStatus: "ENABLED",
  adType: "RESPONSIVE_SEARCH_AD",
  finalUrl: "https://shop.example.com/collections/demo",
  ...core,
  ...video,
  ...over,
});
const device = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  channelType: "SEARCH",
  device: "MOBILE",
  ...core,
  videoViews: 0,
  ...over,
});

const mapOne = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx)[0];

describe("Google Ads detail mappings", () => {
  it("lands the campaign counts, with quartiles as shares times impressions", () => {
    expect(mapOne(mappings.googleCampaignPerformance, campaign())).toMatchObject({
      allConversions: "2.5",
      allConversionsValue: "45.5",
      viewThroughConversions: 3,
      cartRevenue: "120.5",
      engagements: 31,
      videoViews: 900,
      videoP25: "2400",
      videoP50: "1650",
      videoP75: "1200",
      videoP100: "853.6",
    });
  });

  it("nulls Google's video zeros and engagements on types that can't serve video", () => {
    const search = mapOne(
      mappings.googleCampaignPerformance,
      campaign({ channelType: "SEARCH", videoViews: 0, engagements: 0, videoP25Rate: "0" }),
    );
    expect(search).toMatchObject({
      videoViews: null,
      engagements: null,
      videoP25: null,
      videoP100: null,
      // The counts every type has stay.
      allConversions: "2.5",
      viewThroughConversions: 3,
    });
    expect(mapOne(mappings.googleAds, ad())).toMatchObject({ videoViews: null, videoP25: null });
    expect(mapOne(mappings.googleDevices, device())).toMatchObject({ videoViews: null });
    expect(
      mapOne(mappings.googleDevices, device({ channelType: "DEMAND_GEN", videoViews: 7 })),
    ).toMatchObject({ videoViews: 7 });
  });

  it("keeps cart data revenue below zero", () => {
    expect(
      mapOne(mappings.googleCampaignPerformance, campaign({ cartRevenueMicros: "-12500000" })),
    ).toMatchObject({ cartRevenue: "-12.5" });
  });

  it("replays campaign rows landed before ADR 0035 with the new counts empty", () => {
    const old = {
      date: "2026-03-01",
      campaignId: "111",
      campaignName: "Demo",
      channelType: "VIDEO",
      impressions: 10,
      clicks: 1,
      costMicros: "1000000",
      conversions: "0",
      conversionsValue: "0",
      currency: "USD",
    };
    expect(mapOne(mappings.googleCampaignPerformance, old)).toMatchObject({
      allConversions: null,
      viewThroughConversions: null,
      cartRevenue: null,
      engagements: null,
      videoViews: null,
      videoP25: null,
    });
  });

  it("refuses an ad whose landing page still has a query string", () => {
    expect(
      mappings.adDailyRow.safeParse(ad({ finalUrl: "https://shop.example.com/?gclid=x" })).success,
    ).toBe(false);
    expect(mappings.deviceDailyRow.safeParse(device({ device: "UNKNOWN" })).success).toBe(false);
  });
});

describe.runIf(adminUrl)("Google Ads detail mappings, loaded", () => {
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
    const load = mappings.windowLoaderFor("google-ads", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Chicago",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_google_detail");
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
          reportingTimeZone: "America/Chicago",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "google-ads",
          externalAccountId: `${slug}-google`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the campaign counts", async () => {
    await land(A, connA, "campaign_performance_daily", ["campaignId"], [campaign()]);
    const [row] = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adCampaignDaily));
    expect(row).toMatchObject({
      allConversions: "2.500000",
      cartRevenue: "120.500000",
      videoP100: "853.600000",
      videoViews: 900,
    });
  });

  it("loads ad groups and asset groups with their names, each workspace to itself", async () => {
    const rows = [
      adGroup(),
      adGroup({
        adGroupId: "501",
        adGroupName: "Demo Asset Group",
        adGroupType: "ASSET_GROUP",
        channelType: "PERFORMANCE_MAX",
        videoViews: undefined,
        videoP25Rate: undefined,
        videoP50Rate: undefined,
        videoP75Rate: undefined,
        videoP100Rate: undefined,
      }),
    ];
    expect(await land(A, connA, "ad_group_daily", ["campaignId", "adGroupId"], rows)).toBe(2);
    await land(
      B,
      connB,
      "ad_group_daily",
      ["campaignId", "adGroupId"],
      [adGroup({ adGroupName: "Bravo group" })],
    );
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ id: adGroups.adGroupId, name: adGroups.name, type: adGroups.adGroupType })
        .from(adGroups),
    );
    expect(names.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "401", name: "Demo Ad Group", type: "VIDEO_RESPONSIVE" },
      { id: "501", name: "Demo Asset Group", type: "ASSET_GROUP" },
    ]);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ id: adGroupDaily.adGroupId, views: adGroupDaily.videoViews }).from(adGroupDaily),
    );
    expect(facts.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "401", views: 900 },
      { id: "501", views: null },
    ]);
    const bravo = await c.tenant.withWorkspace(B, (tx) => tx.select().from(adGroups));
    expect(bravo.map((r) => r.name)).toEqual(["Bravo group"]);
  });

  it("loads ads with their type and landing page, and a rename applies to all history", async () => {
    const key = ["campaignId", "adGroupId", "adId"];
    await land(A, connA, "ad_daily", key, [
      ad(),
      ad({ date: "2026-03-02", adName: "Demo Headline Renamed" }),
    ]);
    const [named] = await c.tenant.withWorkspace(A, (tx) => tx.select().from(ads));
    expect(named).toMatchObject({
      name: "Demo Headline Renamed",
      adType: "RESPONSIVE_SEARCH_AD",
      finalUrl: "https://shop.example.com/collections/demo",
      adGroupId: "401",
    });
    const facts = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDaily));
    expect(facts).toHaveLength(2);
  });

  it("loads devices, one row per campaign, day and device", async () => {
    await land(
      A,
      connA,
      "device_daily",
      ["campaignId", "device"],
      [device(), device({ device: "DESKTOP", impressions: 5, costMicros: "1500000" })],
    );
    const rows = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ device: adDeviceDaily.device, spend: adDeviceDaily.spend }).from(adDeviceDaily),
    );
    expect(rows.sort((a, b) => a.device.localeCompare(b.device))).toEqual([
      { device: "DESKTOP", spend: "1.500000" },
      { device: "MOBILE", spend: "25.000000" },
    ]);
  });
});
