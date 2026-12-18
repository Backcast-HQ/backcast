// The Pinterest Ads mappings: exact money, categories and names, and a load of rows into the same
// ad tables as Google, Meta and TikTok, each workspace's to itself.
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
const delivery = {
  impressions: 4000,
  clicks: 60,
  spend: "43.17",
  outboundClicks: 30,
  saves: 12,
  engagements: 110,
  currency: "USD",
};
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "626700000001",
  campaignName: "Demo Campaign 1",
  objective: "WEB_CONVERSION",
  ...delivery,
  ...over,
});
const action = (actionType: string, conversions: string, conversionsValue: string, over = {}) => ({
  date: "2026-03-01",
  campaignId: "626700000001",
  actionType,
  conversions,
  conversionsValue,
  currency: "USD",
  ...over,
});
const adGroup = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "626700000001",
  adGroupId: "626800000011",
  adGroupName: "Demo Ad Group 1",
  ...delivery,
  ...over,
});
const ad = (over = {}) => ({
  ...adGroup(),
  adId: "687200000111",
  adName: "Demo Ad 1",
  ...over,
});

describe("pinterest mappings", () => {
  it("loads spend exactly, engagements and outbound clicks, and no campaign conversions", () => {
    const [row] = mappings.pinterestCampaignReport.map(
      mappings.pinterestCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "626700000001",
      sourceTz: "America/Denver",
      currency: "USD",
      impressions: 4000,
      clicks: 60,
      spend: "43.17",
      conversions: null,
      conversionsValue: null,
      // Engagement counts Pinterest doesn't report are null, never zero (ADR 0023).
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      engagements: 110,
      // Outbound clicks are clicks through to the advertiser's page (ADR 0035).
      linkClicks: 30,
      runId: "run",
    });
  });

  it("names a campaign the report leaves blank by its id", () => {
    const [name] =
      mappings.pinterestCampaignReport.dimension?.map(
        mappings.pinterestCampaignReportDaily.parse(
          report({ campaignName: "", objective: undefined }),
        ),
        ctx,
      ) ?? [];
    expect(name).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      campaignId: "626700000001",
      name: "Pinterest campaign 626700000001",
      campaignType: null,
    });
  });

  it("refuses a float amount", () => {
    expect(() =>
      mappings.pinterestCampaignReportDaily.parse(report({ spend: 43.17 as unknown as string })),
    ).toThrow();
  });

  it("counts checkouts as purchases, and classifies the other tag events", () => {
    expect(mappings.pinterestActionCategory("checkout")).toBe("PURCHASE");
    expect(mappings.pinterestActionCategory("add_to_cart")).toBe("ADD_TO_CART");
    expect(mappings.pinterestActionCategory("signup")).toBe("SIGNUP");
    expect(mappings.pinterestActionCategory("lead")).toBe("SUBMIT_LEAD_FORM");
    expect(mappings.pinterestActionCategory("constructor")).toBe("DEFAULT");
    expect(mappings.pinterestActionName("checkout")).toBe("Checkouts");
    expect(mappings.pinterestActionName("toString")).toBe("toString");
  });

  it("maps ad groups and ads with their delivery only", () => {
    const [group] = mappings.pinterestAdGroups.map(
      mappings.pinterestAdGroupReportDaily.parse(adGroup()),
      ctx,
    );
    expect(group).toMatchObject({ adGroupId: "626800000011", spend: "43.17", conversions: null });
    expect(group).not.toHaveProperty("linkClicks");
    const [one] = mappings.pinterestAds.map(mappings.pinterestAdReportDaily.parse(ad()), ctx);
    expect(one).toMatchObject({ adGroupId: "626800000011", adId: "687200000111", clicks: 60 });
  });
});

describe.runIf(adminUrl)("pinterest mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const pinA = randomUUID();
  const pinB = randomUUID();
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
    const load = mappings.windowLoaderFor("pinterest-ads", stream);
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
    db = await migratedDatabase("backcast_wh_pinterest_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", pinA],
      [B, "bravo", pinB],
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
          provider: "pinterest-ads",
          externalAccountId: `${slug}-pinterest`,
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
        pinA,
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
          linkClicks: adCampaignDaily.linkClicks,
        })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, pinA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "43.170000", linkClicks: 30 },
      { date: "2026-03-02", spend: "10.000000", linkClicks: 30 },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: adCampaigns.name, type: adCampaigns.campaignType })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, pinA)),
    );
    expect(names).toEqual([{ name: "Demo Campaign 1", type: "WEB_CONVERSION" }]);
    // Workspace B can't see A's facts or names.
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaignDaily))).toEqual([]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaigns))).toEqual([]);
  });

  it("loads conversions by type, with checkouts as purchases, named", async () => {
    expect(
      await land(
        A,
        pinA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("checkout", "3", "189.99"), action("add_to_cart", "9", "401.5")],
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
        .where(eq(adConversionActionDaily.connectionId, pinA))
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      { action: "add_to_cart", category: "ADD_TO_CART", value: "401.500000", name: "Add to cart" },
      { action: "checkout", category: "PURCHASE", value: "189.990000", name: "Checkouts" },
    ]);
    expect(
      await c.tenant.withWorkspace(B, (tx) => tx.select().from(adConversionActionDaily)),
    ).toEqual([]);
  });

  it("loads ad groups, ads and conversions by ad, with their names", async () => {
    expect(
      await land(A, pinA, "ad_group_report_daily", ["campaignId", "adGroupId"], [adGroup()]),
    ).toBe(1);
    expect(
      await land(A, pinA, "ad_report_daily", ["campaignId", "adGroupId", "adId"], [ad()]),
    ).toBe(1);
    expect(
      await land(
        A,
        pinA,
        "ad_actions_daily",
        ["campaignId", "adGroupId", "adId", "actionType"],
        [action("checkout", "1", "54", { adGroupId: "626800000011", adId: "687200000111" })],
      ),
    ).toBe(1);
    const scoped = <T>(fn: Parameters<typeof c.tenant.withWorkspace<T>>[1]) =>
      c.tenant.withWorkspace(A, fn);
    expect(
      await scoped((tx) =>
        tx.select({ spend: adGroupDaily.spend, id: adGroupDaily.adGroupId }).from(adGroupDaily),
      ),
    ).toEqual([{ spend: "43.170000", id: "626800000011" }]);
    expect(await scoped((tx) => tx.select({ name: adGroups.name }).from(adGroups))).toEqual([
      { name: "Demo Ad Group 1" },
    ]);
    expect(
      await scoped((tx) => tx.select({ id: adDaily.adId, clicks: adDaily.clicks }).from(adDaily)),
    ).toEqual([{ id: "687200000111", clicks: 60 }]);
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
    ).toEqual([{ ad: "687200000111", category: "PURCHASE", value: "54.000000" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adDaily))).toEqual([]);
  });
});
