// The Snapchat Ads mappings: exact money, categories and names, and a load of rows into the same
// ad tables as the other ad platforms, each workspace's to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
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
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };
const CAMPAIGN = "00000000-0000-4000-8000-0000000c0001";
const SQUAD = "00000000-0000-4000-8000-0000000a0001";
const AD = "00000000-0000-4000-8000-0000000b0001";
const delivery = {
  impressions: 4000,
  clicks: 60,
  spend: "43.17",
  videoViews: 900,
  currency: "USD",
};
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  campaignName: "Demo Campaign 1",
  objective: "WEB_CONVERSION",
  ...delivery,
  ...over,
});
const action = (actionType: string, conversions: string, conversionsValue: string, over = {}) => ({
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  actionType,
  conversions,
  conversionsValue,
  currency: "USD",
  ...over,
});
const squad = {
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  adSquadId: SQUAD,
  adSquadName: "Demo Ad Squad 1",
  ...delivery,
};
const ad = {
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  adSquadId: SQUAD,
  adId: AD,
  adName: "Demo Ad 1",
  ...delivery,
};

describe("snapchat mappings", () => {
  it("loads spend exactly, swipe ups as clicks, video views as two-second views, no campaign conversions", () => {
    const [row] = mappings.snapchatCampaignReport.map(
      mappings.snapchatCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: CAMPAIGN,
      sourceTz: "America/Denver",
      currency: "USD",
      impressions: 4000,
      clicks: 60,
      spend: "43.17",
      conversions: null,
      conversionsValue: null,
      // Engagement counts Snap doesn't report are null, never zero (ADR 0023).
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      videoViews2s: 900,
      engagements: null,
      linkClicks: null,
      runId: "run",
    });
  });

  it("refuses a float amount", () => {
    expect(() => mappings.snapchatCampaignReportDaily.parse(report({ spend: 43.17 }))).toThrow();
  });

  it("counts purchases as purchases, and classifies the other events", () => {
    expect(mappings.snapchatActionCategory("purchase")).toBe("PURCHASE");
    expect(mappings.snapchatActionCategory("add_cart")).toBe("ADD_TO_CART");
    expect(mappings.snapchatActionCategory("sign_up")).toBe("SIGNUP");
    expect(mappings.snapchatActionCategory("toString")).toBe("DEFAULT");
    expect(mappings.snapchatActionName("purchase")).toBe("Purchases");
    expect(mappings.snapchatActionName("page_view")).toBe("page_view");
  });

  it("maps ad squads to ad groups, and ads under them", () => {
    const [g] = mappings.snapchatAdSquads.map(
      mappings.snapchatAdSquadReportDaily.parse(squad),
      ctx,
    );
    expect(g).toMatchObject({
      adGroupId: SQUAD,
      campaignId: CAMPAIGN,
      spend: "43.17",
      conversions: null,
    });
    const [a] = mappings.snapchatAds.map(mappings.snapchatAdReportDaily.parse(ad), ctx);
    expect(a).toMatchObject({ adGroupId: SQUAD, adId: AD, clicks: 60 });
  });
});

describe.runIf(adminUrl)("snapchat mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const snapA = randomUUID();
  const snapB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const march = { from: "2026-03-01", to: "2026-03-02" };
  const land = async (ws: string, conn: string, stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, march, rows as never);
    const load = mappings.windowLoaderFor("snapchat-ads", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: march,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_snapchat_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", snapA],
      [B, "bravo", snapB],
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
          provider: "snapchat-ads",
          externalAccountId: `${slug}-snapchat`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts, names and objectives, and keeps them to their workspace", async () => {
    expect(
      await land(
        A,
        snapA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "10" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          date: adCampaignDaily.date,
          spend: adCampaignDaily.spend,
          views: adCampaignDaily.videoViews2s,
        })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, snapA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "43.170000", views: 900 },
      { date: "2026-03-02", spend: "10.000000", views: 900 },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: adCampaigns.name, type: adCampaigns.campaignType })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, snapA)),
    );
    expect(names).toEqual([{ name: "Demo Campaign 1", type: "WEB_CONVERSION" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaignDaily))).toEqual([]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaigns))).toEqual([]);
  });

  it("loads conversions by type, with purchases as purchases, named", async () => {
    expect(
      await land(
        A,
        snapA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("purchase", "3", "189.99"), action("add_cart", "9", "401.5")],
      ),
    ).toBe(2);
    const rows = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          action: adConversionActionDaily.actionId,
          category: adConversionActionDaily.actionCategory,
          value: adConversionActionDaily.conversionsValue,
          name: adConversionActions.name,
        })
        .from(adConversionActionDaily)
        .innerJoin(
          adConversionActions,
          eq(adConversionActions.actionId, adConversionActionDaily.actionId),
        )
        .where(eq(adConversionActionDaily.connectionId, snapA))
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      { action: "add_cart", category: "ADD_TO_CART", value: "401.500000", name: "Add to cart" },
      { action: "purchase", category: "PURCHASE", value: "189.990000", name: "Purchases" },
    ]);
    expect(
      await c.tenant.withWorkspace(B, (tx) => tx.select().from(adConversionActionDaily)),
    ).toEqual([]);
  });

  it("loads ad squads as ad groups, ads and conversions by ad, with their names", async () => {
    expect(
      await land(A, snapA, "ad_squad_report_daily", ["campaignId", "adSquadId"], [squad]),
    ).toBe(1);
    expect(await land(A, snapA, "ad_report_daily", ["campaignId", "adSquadId", "adId"], [ad])).toBe(
      1,
    );
    expect(
      await land(
        A,
        snapA,
        "ad_actions_daily",
        ["campaignId", "adSquadId", "adId", "actionType"],
        [action("purchase", "1", "54", { adSquadId: SQUAD, adId: AD })],
      ),
    ).toBe(1);
    const scoped = <T>(fn: Parameters<typeof c.tenant.withWorkspace<T>>[1]) =>
      c.tenant.withWorkspace(A, fn);
    expect(
      await scoped((tx) =>
        tx.select({ spend: adGroupDaily.spend, id: adGroupDaily.adGroupId }).from(adGroupDaily),
      ),
    ).toEqual([{ spend: "43.170000", id: SQUAD }]);
    expect(await scoped((tx) => tx.select({ name: adGroups.name }).from(adGroups))).toEqual([
      { name: "Demo Ad Squad 1" },
    ]);
    expect(
      await scoped((tx) => tx.select({ id: adDaily.adId, clicks: adDaily.clicks }).from(adDaily)),
    ).toEqual([{ id: AD, clicks: 60 }]);
    expect(await scoped((tx) => tx.select({ name: ads.name }).from(ads))).toEqual([
      { name: "Demo Ad 1" },
    ]);
    expect(
      await scoped((tx) =>
        tx
          .select({
            ad: adDetailActionDaily.adId,
            category: adDetailActionDaily.actionCategory,
            value: adDetailActionDaily.conversionsValue,
          })
          .from(adDetailActionDaily),
      ),
    ).toEqual([{ ad: AD, category: "PURCHASE", value: "54.000000" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adDaily))).toEqual([]);
  });
});
