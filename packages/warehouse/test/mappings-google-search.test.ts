// Google Ads search detail (ADR 0035): keywords, search terms, conversion actions by ad group, and
// search impression share as the counts behind it.
import { randomUUID } from "node:crypto";
import {
  adConversionActions,
  adDetailActionDaily,
  adKeywordDaily,
  adKeywords,
  adSearchShareDaily,
  adSearchTermDaily,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scaledRatio } from "../src/decimal.ts";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Chicago" };
const core = {
  impressions: 300,
  clicks: 14,
  costMicros: "6000000",
  conversions: "2",
  conversionsValue: "200",
  allConversions: "2.5",
  allConversionsValue: "210",
  currency: "USD",
};
const keyword = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  adGroupId: "401",
  criterionId: "701",
  keywordText: "demo widgets",
  matchType: "EXACT",
  keywordStatus: "ENABLED",
  ...core,
  ...over,
});
const term = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  adGroupId: "401",
  kind: "term",
  searchTerm: "demo widgets",
  matchType: "EXACT",
  ...core,
  ...over,
});
const action = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  adGroupId: "401",
  conversionActionId: "customers/1/conversionActions/9",
  conversionActionName: "Demo purchase",
  conversionActionCategory: "PURCHASE",
  conversions: "3.5",
  conversionsValue: "315.5",
  currency: "USD",
  ...over,
});
const share = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  adGroupId: "",
  impressions: 1100,
  searchImpressionShare: "0.55",
  budgetLostShare: "0.15",
  rankLostShare: "0.3",
  ...over,
});

const mapAll = <P, R>(
  m: { payload: { parse: (v: unknown) => P }; map: (p: P, c: typeof ctx) => R[] },
  row: object,
) => m.map(m.payload.parse(row), ctx);

describe("exact ratios", () => {
  it("divides once and rounds half up to six places", () => {
    expect(scaledRatio(1100, "1", "0.55")).toBe("2000");
    expect(scaledRatio(1100, "0.15", "0.55")).toBe("300");
    expect(scaledRatio(1, "1", "3")).toBe("0.333333");
    expect(scaledRatio(2, "1", "3")).toBe("0.666667");
    expect(scaledRatio(0, "1", "0.5")).toBe("0");
    expect(() => scaledRatio(1, "1", "0")).toThrow();
  });
});

describe("Google Ads search mappings", () => {
  it("stores impression share as eligible and lost impressions", () => {
    expect(mapAll(mappings.googleSearchShare, share())).toEqual([
      expect.objectContaining({
        adGroupId: null,
        impressions: 1100,
        eligibleImpressions: "2000",
        lostBudgetImpressions: "300",
        lostRankImpressions: "600",
        capped: false,
      }),
    ]);
  });

  it("flags a day Google sent a bound instead of a share", () => {
    const [over] = mapAll(
      mappings.googleSearchShare,
      share({ searchImpressionShare: "0.08", budgetLostShare: "0", rankLostShare: "0.9001" }),
    );
    expect(over).toMatchObject({ capped: true, eligibleImpressions: "13750" });
    const [under] = mapAll(
      mappings.googleSearchShare,
      share({ searchImpressionShare: "0.0999", adGroupId: "401" }),
    );
    expect(under).toMatchObject({ capped: true, adGroupId: "401" });
    // Each bound belongs to one kind of share: a real share of 90.01%, or 9.99% lost, is a value.
    const [real] = mapAll(
      mappings.googleSearchShare,
      share({ searchImpressionShare: "0.9001", budgetLostShare: "0", rankLostShare: "0.0999" }),
    );
    expect(real).toMatchObject({ capped: false, eligibleImpressions: "1222.086435" });
  });

  it("stores no row for a share of 0: there's nothing to divide by", () => {
    expect(
      mapAll(mappings.googleSearchShare, share({ impressions: 0, searchImpressionShare: "0" })),
    ).toEqual([]);
  });

  it("stores Performance Max terms with no ad group, and the fold with no match type", () => {
    expect(
      mapAll(mappings.googleSearchTerms, term({ adGroupId: "", matchType: "PERFORMANCE_MAX" })),
    ).toEqual([expect.objectContaining({ adGroupId: null, matchType: "PERFORMANCE_MAX" })]);
    expect(
      mapAll(
        mappings.googleSearchTerms,
        term({ kind: "other", searchTerm: "(other)", matchType: "" }),
      ),
    ).toEqual([expect.objectContaining({ folded: true, matchType: null, searchTerm: "(other)" })]);
    expect(
      mappings.searchTermDailyRow.safeParse(term({ kind: "other", searchTerm: "demo" })).success,
    ).toBe(false);
  });

  it("stores ad group actions with no ad", () => {
    expect(mapAll(mappings.googleAdGroupActions, action())).toEqual([
      expect.objectContaining({ adGroupId: "401", adId: null, actionCategory: "PURCHASE" }),
    ]);
  });
});

describe.runIf(adminUrl)("Google Ads search mappings, loaded", () => {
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
    db = await migratedDatabase("backcast_wh_google_search");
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

  it("loads keywords with their text and match type, each workspace to itself", async () => {
    const key = ["campaignId", "adGroupId", "criterionId"];
    expect(
      await land(A, connA, "keyword_daily", key, [
        keyword(),
        // A criterion id is unique only within its ad group.
        keyword({ adGroupId: "402", keywordText: "widgets", matchType: "BROAD" }),
      ]),
    ).toBe(2);
    await land(B, connB, "keyword_daily", key, [keyword({ keywordText: "bravo keyword" })]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ group: adKeywords.adGroupId, text: adKeywords.text, match: adKeywords.matchType })
        .from(adKeywords),
    );
    expect(names.sort((a, b) => a.group.localeCompare(b.group))).toEqual([
      { group: "401", text: "demo widgets", match: "EXACT" },
      { group: "402", text: "widgets", match: "BROAD" },
    ]);
    const facts = await c.tenant.withWorkspace(B, (tx) => tx.select().from(adKeywordDaily));
    expect(facts).toHaveLength(1);
  });

  it("loads search terms, Performance Max's and the fold beside the rest", async () => {
    const key = ["campaignId", "adGroupId", "kind", "searchTerm", "matchType"];
    const rows = [
      term(),
      term({ matchType: "NEAR_EXACT", impressions: 40 }),
      term({ adGroupId: "", campaignId: "222", matchType: "PERFORMANCE_MAX" }),
      term({ kind: "other", searchTerm: "(other)", matchType: "", impressions: 7 }),
      term({
        adGroupId: "",
        campaignId: "222",
        kind: "other",
        searchTerm: "(other)",
        matchType: "",
      }),
    ];
    expect(await land(A, connA, "search_term_daily", key, rows)).toBe(5);
    // A reload replaces the window, Performance Max's null ad group rows included.
    expect(await land(A, connA, "search_term_daily", key, rows)).toBe(5);
    const loaded = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          group: adSearchTermDaily.adGroupId,
          match: adSearchTermDaily.matchType,
          folded: adSearchTermDaily.folded,
        })
        .from(adSearchTermDaily),
    );
    expect(loaded.filter((r) => r.group === null)).toHaveLength(2);
    expect(loaded.filter((r) => r.folded)).toEqual([
      { group: "401", match: null, folded: true },
      { group: null, match: null, folded: true },
    ]);
  });

  it("loads conversion actions by ad group, with the action's name", async () => {
    const key = ["campaignId", "adGroupId", "conversionActionId"];
    await land(A, connA, "ad_group_action_daily", key, [
      action(),
      action({ adGroupId: "402", conversions: "1" }),
    ]);
    const rows = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adDetailActionDaily));
    expect(rows.map((r) => [r.adGroupId, r.adId, r.conversions]).sort()).toEqual([
      ["401", null, "3.500000"],
      ["402", null, "1.000000"],
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) => tx.select().from(adConversionActions));
    expect(names.map((n) => n.name)).toEqual(["Demo purchase"]);
  });

  it("loads impression share for campaigns and ad groups, and replays the window", async () => {
    const key = ["campaignId", "adGroupId"];
    const rows = [share(), share({ adGroupId: "401", impressions: 800 })];
    expect(await land(A, connA, "search_share_daily", key, rows)).toBe(2);
    expect(await land(A, connA, "search_share_daily", key, rows)).toBe(2);
    const loaded = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          group: adSearchShareDaily.adGroupId,
          eligible: adSearchShareDaily.eligibleImpressions,
        })
        .from(adSearchShareDaily),
    );
    expect(loaded.sort((a, b) => String(a.group).localeCompare(String(b.group)))).toEqual([
      { group: "401", eligible: "1454.545455" },
      { group: null, eligible: "2000.000000" },
    ]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adSearchShareDaily))).toEqual(
      [],
    );
  });
});
