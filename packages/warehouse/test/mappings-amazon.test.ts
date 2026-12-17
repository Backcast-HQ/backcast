// Amazon Ads into the ad tables: campaigns with their 7-day purchases, the purchases action, ad
// groups, keywords and search terms, mapped and loaded, each workspace to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  adSearchTermDaily,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/Los_Angeles",
};
const delivery = {
  impressions: 4210,
  clicks: 37,
  spend: "41.27",
  purchases7d: 3,
  sales7d: "89.85",
  currency: "USD",
};
const campaign = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "300000000000000001",
  campaignName: "Demo Campaign",
  campaignStatus: "ENABLED",
  ...delivery,
  purchases14d: 4,
  sales14d: "119.80",
  unitsSold7d: 4,
  ...over,
});
const action = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "300000000000000001",
  actionType: "purchases_7d",
  conversions: "3",
  conversionsValue: "89.85",
  currency: "USD",
  ...over,
});
const adGroup = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "300000000000000001",
  adGroupId: "211",
  adGroupName: "Demo Ad Group",
  adGroupStatus: "ENABLED",
  ...delivery,
  ...over,
});
const keyword = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "300000000000000001",
  adGroupId: "211",
  keywordId: "411",
  keywordText: "demo widget",
  matchType: "EXACT",
  keywordStatus: "ENABLED",
  ...delivery,
  ...over,
});
const term = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "300000000000000001",
  adGroupId: "211",
  searchTerm: "demo widget",
  matchType: "EXACT",
  ...delivery,
  ...over,
});

const mapOne = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx)[0];

describe("Amazon Ads mappings", () => {
  it("lands a campaign's spend with its 7-day purchases as its conversions", () => {
    expect(mapOne(mappings.amazonCampaignReport, campaign())).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "300000000000000001",
      sourceTz: "America/Los_Angeles",
      currency: "USD",
      impressions: 4210,
      clicks: 37,
      spend: "41.27",
      conversions: "3",
      conversionsValue: "89.85",
      runId: "run",
    });
  });

  it("names a campaign as Sponsored Products, and by its id when Amazon sent no name", () => {
    const [named] =
      mappings.amazonCampaignReport.dimension?.map(
        mappings.amazonCampaignReportDaily.parse(campaign({ campaignName: "" })),
        ctx,
      ) ?? [];
    expect(named).toMatchObject({
      name: "Amazon campaign 300000000000000001",
      status: "ENABLED",
      campaignType: "SPONSORED_PRODUCTS",
    });
  });

  it("classifies the purchases as PURCHASE and anything else as DEFAULT", () => {
    expect(mapOne(mappings.amazonCampaignActions, action())).toMatchObject({
      actionId: "purchases_7d",
      actionCategory: "PURCHASE",
    });
    expect(mappings.amazonActionCategory("purchases_14d")).toBe("DEFAULT");
    expect(mappings.amazonActionName("purchases_7d")).toBe("Purchases on Amazon (7-day click)");
  });

  it("lands keywords by keyword id, and search terms unfolded", () => {
    expect(mapOne(mappings.amazonKeywords, keyword())).toMatchObject({
      adGroupId: "211",
      criterionId: "411",
      conversions: "3",
    });
    expect(mapOne(mappings.amazonSearchTerms, term())).toMatchObject({
      adGroupId: "211",
      searchTerm: "demo widget",
      matchType: "EXACT",
      folded: false,
    });
  });
});

describe.runIf(adminUrl)("Amazon Ads mappings, loaded", () => {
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
    const load = mappings.windowLoaderFor("amazon-ads", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Los_Angeles",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_amazon");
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
          reportingTimeZone: "America/Los_Angeles",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "amazon-ads",
          externalAccountId: `${slug}-amazon`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads every level, each workspace to itself", async () => {
    for (const [ws, conn, suffix] of [
      [A, connA, "alpha"],
      [B, connB, "bravo"],
    ] as const) {
      await land(
        ws,
        conn,
        "campaign_report_daily",
        ["campaignId"],
        [campaign({ campaignName: `Campaign ${suffix}` })],
      );
      await land(
        ws,
        conn,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action({ conversions: suffix === "alpha" ? "3" : "5" })],
      );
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
        "keyword_report_daily",
        ["campaignId", "adGroupId", "keywordId"],
        [keyword({ keywordText: `widget ${suffix}` })],
      );
      await land(
        ws,
        conn,
        "search_term_report_daily",
        ["campaignId", "adGroupId", "searchTerm", "matchType"],
        [term(), term({ searchTerm: `${suffix} widget`, matchType: "PHRASE" })],
      );
    }
    for (const [ws, suffix, conversions] of [
      [A, "alpha", "3.000000"],
      [B, "bravo", "5.000000"],
    ] as const) {
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adCampaignDaily))).toEqual([
        expect.objectContaining({
          campaignId: "300000000000000001",
          spend: "41.270000",
          conversions: "3.000000",
          conversionsValue: "89.850000",
        }),
      ]);
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adCampaigns))).map(
          (r) => r.name,
        ),
      ).toEqual([`Campaign ${suffix}`]);
      expect(
        await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adConversionActionDaily)),
      ).toEqual([expect.objectContaining({ actionCategory: "PURCHASE", conversions })]);
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adConversionActions))).map(
          (r) => r.name,
        ),
      ).toEqual(["Purchases on Amazon (7-day click)"]);
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroups))).map((r) => r.name),
      ).toEqual([`Group ${suffix}`]);
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroupDaily))).toHaveLength(
        1,
      );
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adKeywords))).map((k) => [
          k.text,
          k.matchType,
        ]),
      ).toEqual([[`widget ${suffix}`, "EXACT"]]);
      expect(
        await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adKeywordDaily)),
      ).toHaveLength(1);
      const terms = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adSearchTermDaily));
      expect(terms.map((t) => [t.searchTerm, t.matchType, t.folded]).sort()).toEqual([
        [`${suffix} widget`, "PHRASE", false],
        ["demo widget", "EXACT", false],
      ]);
    }
  });
});
