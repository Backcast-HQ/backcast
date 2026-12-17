// The Criteo mappings: exact money, post-click and post-view sales kept apart, names, and a load of
// rows into the same ad tables as the other ad platforms, each workspace's to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDetailActionDaily,
  adGroupDaily,
  adGroups,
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
const CAMPAIGN = "200001";
const GROUP = "300001";
const delivery = { impressions: 4000, clicks: 60, spend: "43.17", currency: "USD" };
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  campaignName: "Demo Retargeting",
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
const group = {
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  adGroupId: GROUP,
  adGroupName: "Demo Ad Set 1",
  ...delivery,
};

describe("criteo mappings", () => {
  it("loads spend exactly, with no engagement and no campaign conversions", () => {
    const [row] = mappings.criteoCampaignReport.map(
      mappings.criteoCampaignReportDaily.parse(report()),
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
      // Engagement counts Criteo doesn't report are null, never zero (ADR 0023).
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      videoViews2s: null,
      engagements: null,
      linkClicks: null,
      runId: "run",
    });
  });

  it("refuses a float amount", () => {
    expect(() => mappings.criteoCampaignReportDaily.parse(report({ spend: 43.17 }))).toThrow();
  });

  it("counts post-click sales as purchases, and keeps post-view sales apart", () => {
    expect(mappings.criteoActionCategory("sales_post_click_30d")).toBe("PURCHASE");
    expect(mappings.criteoActionCategory("sales_post_view_24h")).toBe("DEFAULT");
    expect(mappings.criteoActionCategory("toString")).toBe("DEFAULT");
    expect(mappings.criteoActionName("sales_post_view_24h")).toBe("Sales (post-view, 24 hours)");
    expect(mappings.criteoActionName("other")).toBe("other");
  });

  it("maps ad sets as ad groups, and their sales with no ad", () => {
    const [g] = mappings.criteoAdGroups.map(mappings.criteoAdGroupReportDaily.parse(group), ctx);
    expect(g).toMatchObject({ adGroupId: GROUP, campaignId: CAMPAIGN, conversions: null });
    const [a] = mappings.criteoAdGroupActions.map(
      mappings.criteoAdGroupActionsDaily.parse(
        action("sales_post_view_24h", "2", "40.5", { adGroupId: GROUP }),
      ),
      ctx,
    );
    expect(a).toMatchObject({ adGroupId: GROUP, adId: null, actionCategory: "DEFAULT" });
  });
});

describe.runIf(adminUrl)("criteo mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const criteoA = randomUUID();
  const criteoB = randomUUID();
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
    const load = mappings.windowLoaderFor("criteo", stream);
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
    db = await migratedDatabase("backcast_wh_criteo_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", criteoA],
      [B, "bravo", criteoB],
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
          provider: "criteo",
          externalAccountId: `${slug}-criteo`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts and names, and keeps them to their workspace", async () => {
    expect(
      await land(
        A,
        criteoA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "10" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ date: adCampaignDaily.date, spend: adCampaignDaily.spend })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, criteoA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "43.170000" },
      { date: "2026-03-02", spend: "10.000000" },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ name: adCampaigns.name }).from(adCampaigns),
    );
    expect(names).toEqual([{ name: "Demo Retargeting" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaignDaily))).toEqual([]);
  });

  it("loads post-click and post-view sales as separate actions, named", async () => {
    expect(
      await land(
        A,
        criteoA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("sales_post_click_30d", "3", "189.99"), action("sales_post_view_24h", "2", "40.5")],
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
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      {
        action: "sales_post_click_30d",
        category: "PURCHASE",
        value: "189.990000",
        name: "Sales (post-click, 30 days)",
      },
      {
        action: "sales_post_view_24h",
        category: "DEFAULT",
        value: "40.500000",
        name: "Sales (post-view, 24 hours)",
      },
    ]);
    expect(
      await c.tenant.withWorkspace(B, (tx) => tx.select().from(adConversionActionDaily)),
    ).toEqual([]);
  });

  it("loads ad sets and their sales, with their names", async () => {
    expect(
      await land(A, criteoA, "ad_group_report_daily", ["campaignId", "adGroupId"], [group]),
    ).toBe(1);
    expect(
      await land(
        A,
        criteoA,
        "ad_group_actions_daily",
        ["campaignId", "adGroupId", "actionType"],
        [action("sales_post_click_30d", "1", "54", { adGroupId: GROUP })],
      ),
    ).toBe(1);
    const scoped = <T>(fn: Parameters<typeof c.tenant.withWorkspace<T>>[1]) =>
      c.tenant.withWorkspace(A, fn);
    expect(
      await scoped((tx) =>
        tx.select({ spend: adGroupDaily.spend, id: adGroupDaily.adGroupId }).from(adGroupDaily),
      ),
    ).toEqual([{ spend: "43.170000", id: GROUP }]);
    expect(await scoped((tx) => tx.select({ name: adGroups.name }).from(adGroups))).toEqual([
      { name: "Demo Ad Set 1" },
    ]);
    expect(
      await scoped((tx) =>
        tx
          .select({
            group: adDetailActionDaily.adGroupId,
            ad: adDetailActionDaily.adId,
            value: adDetailActionDaily.conversionsValue,
          })
          .from(adDetailActionDaily),
      ),
    ).toEqual([{ group: GROUP, ad: null, value: "54.000000" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adGroupDaily))).toEqual([]);
  });
});
