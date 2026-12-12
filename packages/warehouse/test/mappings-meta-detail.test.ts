// Meta Ads detail below the campaign (ADR 0035): ad sets, ads, devices, actions by ad and by
// device, and the video counts, mapped and loaded.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };
const delivery = { impressions: 2000, clicks: 31, spend: "20.5", currency: "USD" };
const video = {
  videoViews: 820,
  videoViews2s: 640,
  videoThruplays: 210,
  videoP25: 500,
  videoP50: 300,
  videoP75: 220,
  videoP100: 150,
};
const campaign = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "238",
  campaignName: "Demo Video",
  objective: "OUTCOME_AWARENESS",
  ...delivery,
  ...video,
  ...over,
});
const adSet = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "238",
  adSetId: "2381",
  adSetName: "Demo Ad Set",
  ...delivery,
  ...video,
  ...over,
});
const ad = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "238",
  adSetId: "2381",
  adId: "2382",
  adName: "Demo Carousel Ad",
  adStatus: "ACTIVE",
  adType: "CAROUSEL",
  finalUrl: "https://shop.example.com/collections/demo",
  ...delivery,
  ...video,
  ...over,
});
const device = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "238",
  device: "MOBILE",
  ...delivery,
  videoViews: 820,
  ...over,
});
const action = {
  date: "2026-03-01",
  campaignId: "238",
  actionType: "omni_purchase",
  conversions: "3",
  conversionsValue: "240.5",
  currency: "USD",
};

const mapOne = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx)[0];

describe("Meta Ads detail mappings", () => {
  it("lands the campaign video counts, and none on rows landed before them", () => {
    expect(mapOne(mappings.metaCampaignInsights, campaign())).toMatchObject({
      videoViews: 820,
      videoViews2s: 640,
      videoThruplays: 210,
      videoP25: "500",
      videoP100: "150",
      conversions: null,
    });
    const { videoViews: _v, videoViews2s: _2, videoThruplays: _t, ...old } = campaign();
    const { videoP25: _25, videoP50: _50, videoP75: _75, videoP100: _100, ...older } = old;
    expect(mapOne(mappings.metaCampaignInsights, older)).toMatchObject({
      videoViews: null,
      videoP25: null,
    });
  });

  it("classifies actions by ad and by device as the campaign's are", () => {
    expect(
      mapOne(mappings.metaAdActions, { ...action, adSetId: "2381", adId: "2382" }),
    ).toMatchObject({ adGroupId: "2381", adId: "2382", actionCategory: "PURCHASE" });
    expect(
      mapOne(mappings.metaDeviceActions, {
        ...action,
        actionType: "link_click",
        device: "DESKTOP",
      }),
    ).toMatchObject({ device: "DESKTOP", actionCategory: "DEFAULT" });
  });

  it("refuses a device Meta's names weren't mapped into", () => {
    expect(mappings.deviceInsightsDaily.safeParse(device({ device: "iphone" })).success).toBe(
      false,
    );
  });
});

describe.runIf(adminUrl)("Meta Ads detail mappings, loaded", () => {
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
    const load = mappings.windowLoaderFor("meta-ads", stream);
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
    db = await migratedDatabase("backcast_wh_meta_detail");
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
          provider: "meta-ads",
          externalAccountId: `${slug}-meta`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the campaign video counts", async () => {
    await land(A, connA, "campaign_insights_daily", ["campaignId"], [campaign()]);
    const [row] = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adCampaignDaily));
    expect(row).toMatchObject({ videoViews: 820, videoThruplays: 210, videoP100: "150.000000" });
  });

  it("loads ad sets with their names, each workspace to itself", async () => {
    await land(A, connA, "ad_set_insights_daily", ["campaignId", "adSetId"], [adSet()]);
    await land(
      B,
      connB,
      "ad_set_insights_daily",
      ["campaignId", "adSetId"],
      [adSet({ adSetName: "Bravo set" })],
    );
    const names = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adGroups));
    expect(names.map((n) => [n.adGroupId, n.name, n.adGroupType])).toEqual([
      ["2381", "Demo Ad Set", null],
    ]);
    const facts = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adGroupDaily));
    expect(facts).toEqual([
      expect.objectContaining({ spend: "20.500000", videoViews: 820, conversions: null }),
    ]);
  });

  it("loads ads with their format and landing page", async () => {
    await land(
      A,
      connA,
      "ad_insights_daily",
      ["campaignId", "adSetId", "adId"],
      [ad(), ad({ adId: "2383", adName: "Ad 2383", adType: undefined, finalUrl: undefined })],
    );
    const names = await c.tenant.withWorkspace(A, (tx) => tx.select().from(ads));
    expect(names.map((n) => [n.adId, n.adType, n.finalUrl]).sort()).toEqual([
      ["2382", "CAROUSEL", "https://shop.example.com/collections/demo"],
      ["2383", null, null],
    ]);
    expect(await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDaily))).toHaveLength(2);
    // Another workspace's ad, with the same id, stays its own.
    await land(
      B,
      connB,
      "ad_insights_daily",
      ["campaignId", "adSetId", "adId"],
      [ad({ adName: "Bravo ad", finalUrl: "https://bravo.example.com/" })],
    );
    const mine = await c.tenant.withWorkspace(A, (tx) => tx.select().from(ads));
    expect(mine.map((n) => n.name).sort()).toEqual(["Ad 2383", "Demo Carousel Ad"]);
    const theirs = await c.tenant.withWorkspace(B, (tx) => tx.select().from(ads));
    expect(theirs.map((n) => [n.name, n.finalUrl])).toEqual([
      ["Bravo ad", "https://bravo.example.com/"],
    ]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adDaily))).toHaveLength(1);
  });

  it("loads devices and actions by ad and by device", async () => {
    await land(
      A,
      connA,
      "device_insights_daily",
      ["campaignId", "device"],
      [device(), device({ device: "DESKTOP", videoViews: 0 })],
    );
    await land(
      A,
      connA,
      "ad_actions_daily",
      ["campaignId", "adSetId", "adId", "actionType"],
      [{ ...action, adSetId: "2381", adId: "2382" }],
    );
    await land(
      A,
      connA,
      "device_actions_daily",
      ["campaignId", "device", "actionType"],
      [{ ...action, device: "MOBILE" }],
    );
    const devices = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDeviceDaily));
    expect(devices.map((d) => d.device).sort()).toEqual(["DESKTOP", "MOBILE"]);
    const byAd = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDetailActionDaily));
    expect(byAd).toEqual([
      expect.objectContaining({ adGroupId: "2381", adId: "2382", conversions: "3.000000" }),
    ]);
    const byDevice = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDeviceActionDaily));
    expect(byDevice).toEqual([
      expect.objectContaining({ device: "MOBILE", actionCategory: "PURCHASE" }),
    ]);
    // Another workspace's rows land beside these, and neither sees the other's.
    await land(
      B,
      connB,
      "device_insights_daily",
      ["campaignId", "device"],
      [device({ device: "TABLET", videoViews: undefined })],
    );
    await land(
      B,
      connB,
      "ad_actions_daily",
      ["campaignId", "adSetId", "adId", "actionType"],
      [{ ...action, adSetId: "2381", adId: "2382", conversions: "9" }],
    );
    await land(
      B,
      connB,
      "device_actions_daily",
      ["campaignId", "device", "actionType"],
      [{ ...action, device: "TABLET" }],
    );
    for (const [ws, devices, conversions] of [
      [A, ["DESKTOP", "MOBILE"], "3.000000"],
      [B, ["TABLET"], "9.000000"],
    ] as const) {
      const rows = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDeviceDaily));
      expect(rows.map((d) => d.device).sort()).toEqual(devices);
      const acts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDetailActionDaily));
      expect(acts.map((a) => a.conversions)).toEqual([conversions]);
      const byDev = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDeviceActionDaily));
      expect(byDev.map((a) => a.device)).toEqual([ws === A ? "MOBILE" : "TABLET"]);
    }
    const [tablet] = await c.tenant.withWorkspace(B, (tx) => tx.select().from(adDeviceDaily));
    expect(tablet?.videoViews).toBeNull();
  });
});
