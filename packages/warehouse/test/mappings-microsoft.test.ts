// Microsoft Advertising into wh (ADR 0035): campaigns, conversion goals, ad groups, keywords and
// search terms, mapped, then loaded with each workspace kept to itself.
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Chicago" };
const core = {
  impressions: 1250,
  clicks: 64,
  spend: "42.17",
  conversions: "3",
  conversionsValue: "181.5",
  allConversions: "4.5",
  allConversionsValue: "199",
  currency: "USD",
};
const campaign = (over = {}) => ({
  date: "2026-12-01",
  campaignId: "140000001",
  campaignName: "Demo Brand Search",
  campaignStatus: "Active",
  campaignType: "SEARCH_AND_CONTENT",
  ...core,
  viewThroughConversions: "0.5",
  ...over,
});
const goal = (over = {}) => ({
  date: "2026-12-01",
  campaignId: "140000001",
  goalId: "55000001",
  goalName: "Demo Purchase",
  goalType: "Event",
  goalCategory: "PURCHASE",
  conversions: "3",
  conversionsValue: "181.5",
  primaryConversions: "3",
  primaryConversionsValue: "181.5",
  currency: "USD",
  ...over,
});
const adGroup = (over = {}) => ({
  date: "2026-12-01",
  campaignId: "140000001",
  adGroupId: "150000001",
  adGroupName: "Demo Brand Terms",
  adGroupStatus: "Active",
  adGroupType: "STANDARD",
  ...core,
  ...over,
});
const keyword = (over = {}) => ({
  date: "2026-12-01",
  campaignId: "140000001",
  adGroupId: "150000001",
  criterionId: "160000001",
  keywordText: "demo store",
  matchType: "EXACT",
  keywordStatus: "Active",
  ...core,
  ...over,
});
const term = (over = {}) => ({
  date: "2026-12-01",
  campaignId: "140000001",
  adGroupId: "150000001",
  kind: "term",
  searchTerm: "demo store",
  matchType: "EXACT",
  ...core,
  ...over,
});

const mapOne = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx)[0];

describe("Microsoft Advertising mappings", () => {
  it("lands campaign totals with Microsoft's conversions, and view-throughs stay in raw", () => {
    expect(mapOne(mappings.microsoftCampaignPerformance, campaign())).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-12-01",
      campaignId: "140000001",
      sourceTz: "America/Chicago",
      currency: "USD",
      runId: "run",
      impressions: 1250,
      clicks: 64,
      spend: "42.17",
      conversions: "3",
      conversionsValue: "181.5",
      allConversions: "4.5",
      allConversionsValue: "199",
    });
  });

  it("lands each goal as a conversion action, classified", () => {
    expect(mapOne(mappings.microsoftConversionGoals, goal())).toMatchObject({
      actionId: "55000001",
      actionCategory: "PURCHASE",
      conversions: "3",
    });
    expect(
      mappings.microsoftConversionGoals.dimension?.map(
        mappings.microsoftConversionGoalDaily.parse(goal()),
        ctx,
      ),
    ).toEqual([
      { workspaceId: "ws", connectionId: "conn", actionId: "55000001", name: "Demo Purchase" },
    ]);
  });

  it("stores the folded search term tail as folded, with no match type", () => {
    expect(
      mapOne(
        mappings.microsoftSearchTerms,
        term({ kind: "other", searchTerm: "(other)", matchType: "" }),
      ),
    ).toMatchObject({ searchTerm: "(other)", matchType: null, folded: true });
    expect(() =>
      mappings.microsoftSearchTermDaily.parse(term({ kind: "other", matchType: "" })),
    ).toThrow();
  });

  it("refuses an amount that isn't an exact decimal", () => {
    expect(() =>
      mappings.microsoftCampaignPerformanceDaily.parse(campaign({ spend: 4.2 })),
    ).toThrow();
  });
});

describe.runIf(adminUrl)("Microsoft Advertising mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-12-01", to: "2026-12-02" };
  const land = async (ws: string, conn: string, stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("microsoft-ads", stream);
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
    db = await migratedDatabase("backcast_wh_microsoft_ads");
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
          provider: "microsoft-ads",
          externalAccountId: `${slug}-microsoft`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads every stream, each workspace to itself", async () => {
    for (const [ws, conn, suffix, spend] of [
      [A, connA, "alpha", "42.17"],
      [B, connB, "bravo", "7.5"],
    ] as const) {
      await land(
        ws,
        conn,
        "campaign_performance_daily",
        ["campaignId"],
        [campaign({ campaignName: `Campaign ${suffix}`, spend })],
      );
      await land(ws, conn, "conversion_goal_daily", ["campaignId", "goalId"], [goal()]);
      await land(
        ws,
        conn,
        "ad_group_daily",
        ["campaignId", "adGroupId"],
        [adGroup({ adGroupName: `Group ${suffix}` })],
      );
      await land(
        ws,
        conn,
        "keyword_daily",
        ["campaignId", "adGroupId", "criterionId"],
        [keyword()],
      );
      await land(
        ws,
        conn,
        "search_term_daily",
        ["campaignId", "adGroupId", "kind", "searchTerm", "matchType"],
        [term(), term({ kind: "other", searchTerm: "(other)", matchType: "", spend: "1" })],
      );
    }
    for (const [ws, suffix, spend] of [
      [A, "alpha", "42.170000"],
      [B, "bravo", "7.500000"],
    ] as const) {
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adCampaignDaily))).toEqual([
        expect.objectContaining({
          spend,
          conversions: "3.000000",
          allConversionsValue: "199.000000",
          viewThroughConversions: null,
        }),
      ]);
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adCampaigns))).map(
          (r) => r.name,
        ),
      ).toEqual([`Campaign ${suffix}`]);
      expect(
        await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adConversionActionDaily)),
      ).toEqual([expect.objectContaining({ actionId: "55000001", actionCategory: "PURCHASE" })]);
      expect(
        await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adConversionActions)),
      ).toHaveLength(1);
      expect(
        (await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroups))).map((r) => r.name),
      ).toEqual([`Group ${suffix}`]);
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroupDaily))).toHaveLength(
        1,
      );
      expect(await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adKeywords))).toEqual([
        expect.objectContaining({ text: "demo store", matchType: "EXACT" }),
      ]);
      expect(
        await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adKeywordDaily)),
      ).toHaveLength(1);
      const terms = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adSearchTermDaily));
      expect(terms.map((t) => [t.searchTerm, t.matchType, t.folded]).sort()).toEqual([
        ["(other)", null, true],
        ["demo store", "EXACT", false],
      ]);
    }
  });
});
