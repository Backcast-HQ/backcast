// The Google Ads and Meta mappings: exact money, categories, names, and a load of real rows.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  clients,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Chicago" };
const google = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "111",
  campaignName: "Search | Brand",
  impressions: 1000,
  clicks: 40,
  costMicros: "12345678",
  conversions: "2.5",
  conversionsValue: "120.10",
  currency: "USD",
  ...over,
});

describe("ads mappings", () => {
  it("is one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("converts Google micros exactly and keeps fractional conversions", () => {
    const [row] = mappings.googleCampaignPerformance.map(
      mappings.campaignPerformanceDaily.parse(google()),
      ctx,
    );
    expect(row).toMatchObject({
      spend: "12.345678",
      conversions: "2.5",
      sourceTz: "America/Chicago",
    });
  });

  it("refuses rows that drift from the Google shape", () => {
    expect(
      mappings.campaignPerformanceDaily.safeParse(google({ costMicros: "12.5" })).success,
    ).toBe(false);
    expect(
      mappings.campaignPerformanceDaily.safeParse(google({ spend: "1", costMicros: undefined }))
        .success,
    ).toBe(false);
  });

  it("leaves Meta campaign conversions empty, and classifies Meta actions", () => {
    const [row] = mappings.metaCampaignInsights.map(
      mappings.campaignInsightsDaily.parse({
        date: "2026-03-01",
        campaignId: "222",
        campaignName: "Prospecting",
        impressions: 10,
        clicks: 1,
        spend: "3.21",
        currency: "EUR",
      }),
      ctx,
    );
    expect(row).toMatchObject({ spend: "3.21", conversions: null, conversionsValue: null });
    expect(mappings.metaActionCategory("omni_purchase")).toBe("PURCHASE");
    expect(mappings.metaActionCategory("omni_add_to_cart")).toBe("ADD_TO_CART");
    expect(mappings.metaActionCategory("lead")).toBe("SUBMIT_LEAD_FORM");
    // The same purchases under overlapping types are kept but never counted a second time.
    for (const alias of [
      "purchase",
      "offsite_conversion.fb_pixel_purchase",
      "onsite_web_purchase",
      "onsite_web_app_purchase",
      "link_click",
      "constructor",
    ]) {
      expect(mappings.metaActionCategory(alias), alias).toBe("DEFAULT");
    }
  });
});

describe.runIf(adminUrl)("ads mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const googleA = randomUUID();
  const metaA = randomUUID();
  const googleB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    target: { ws: string; conn: string; provider: string },
    stream: string,
    key: string[],
    window: { from: string; to: string },
    rows: object[],
  ) => {
    await rawDestination({
      db: c,
      workspaceId: target.ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(target.conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor(target.provider, stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: target.ws,
      connectionId: target.conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Chicago",
    });
  };
  const campaigns = (ws: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          conn: adCampaigns.connectionId,
          name: adCampaigns.name,
          status: adCampaigns.status,
        })
        .from(adCampaigns),
    );
  const march = { from: "2026-03-01", to: "2026-03-02" };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ads_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conns] of [
      [
        A,
        "alpha",
        [
          [googleA, "google-ads"],
          [metaA, "meta-ads"],
        ],
      ],
      [B, "bravo", [[googleB, "google-ads"]]],
    ] as const) {
      const client = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: slug,
          reportingTimeZone: "America/Chicago",
          reportingCurrency: "USD",
        });
        for (const [id, provider] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            clientId: client,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: slug,
          });
        }
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  const gA = () => ({ ws: A, conn: googleA, provider: "google-ads" });

  it("loads campaign facts and names, and a rename applies to all history", async () => {
    const rows = [
      google({ date: "2026-03-01", campaignName: "Brand", campaignStatus: "ENABLED" }),
      google({ date: "2026-03-02", campaignName: "Search | Brand", costMicros: "1000000" }),
    ];
    expect(await landAndLoad(gA(), "campaign_performance_daily", ["campaignId"], march, rows)).toBe(
      2,
    );
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ spend: sql<string>`sum(${adCampaignDaily.spend})` }).from(adCampaignDaily),
    );
    expect(facts[0]?.spend).toBe("13.345678");
    // The later day's name wins, and its missing status keeps the one already known.
    expect(await campaigns(A)).toEqual([
      { conn: googleA, name: "Search | Brand", status: "ENABLED" },
    ]);
  });

  it("keeps the newer name when an older window is reloaded", async () => {
    const january = { from: "2026-01-10", to: "2026-01-10" };
    const old = [google({ date: "2026-01-10", campaignName: "Brand" })];
    expect(
      await landAndLoad(gA(), "campaign_performance_daily", ["campaignId"], january, old),
    ).toBe(1);
    expect((await campaigns(A)).map((r) => r.name)).toEqual(["Search | Brand"]);
  });

  it("keeps each workspace's names to itself", async () => {
    const rows = [google({ campaignName: "Bravo brand" })];
    await landAndLoad(
      { ws: B, conn: googleB, provider: "google-ads" },
      "campaign_performance_daily",
      ["campaignId"],
      march,
      rows,
    );
    expect(await campaigns(B)).toEqual([{ conn: googleB, name: "Bravo brand", status: null }]);
    expect((await campaigns(A)).map((r) => r.name)).toEqual(["Search | Brand"]);
  });

  it("loads conversion actions and their names", async () => {
    const action = (actionId: string, name: string, category: string, n: string) => ({
      date: "2026-03-01",
      campaignId: "111",
      conversionActionId: actionId,
      conversionActionName: name,
      conversionActionCategory: category,
      conversions: n,
      conversionsValue: "0",
      currency: "USD",
    });
    const rows = [
      action("customers/1/conversionActions/1", "Purchase", "PURCHASE", "2"),
      action("customers/1/conversionActions/2", "Add to cart", "ADD_TO_CART", "9"),
    ];
    expect(
      await landAndLoad(
        gA(),
        "conversion_action_daily",
        ["campaignId", "conversionActionId"],
        march,
        rows,
      ),
    ).toBe(2);
    const purchases = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ n: adConversionActionDaily.conversions, name: adConversionActions.name })
        .from(adConversionActionDaily)
        .leftJoin(
          adConversionActions,
          eq(adConversionActions.actionId, adConversionActionDaily.actionId),
        )
        .where(eq(adConversionActionDaily.actionCategory, "PURCHASE")),
    );
    expect(purchases).toEqual([{ n: "2.000000", name: "Purchase" }]);
  });

  it("loads Meta campaigns with no conversions, and counts each purchase once", async () => {
    const mA = { ws: A, conn: metaA, provider: "meta-ads" };
    await landAndLoad(mA, "campaign_insights_daily", ["campaignId"], march, [
      {
        date: "2026-03-01",
        campaignId: "m1",
        campaignName: "Prospecting",
        objective: "OUTCOME_SALES",
        impressions: 100,
        clicks: 3,
        spend: "4.50",
        currency: "USD",
      },
    ]);
    const actions = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"].map(
      (actionType) => ({
        date: "2026-03-01",
        campaignId: "m1",
        actionType,
        conversions: "5",
        conversionsValue: "150.00",
        currency: "USD",
      }),
    );
    expect(
      await landAndLoad(mA, "campaign_actions_daily", ["campaignId", "actionType"], march, actions),
    ).toBe(3);
    const [totals] = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          conversions: sql<string | null>`sum(${adCampaignDaily.conversions})`,
          purchases: sql<string>`(select sum(conversions) from wh.ad_conversion_action_daily
            where connection_id = ${metaA} and action_category = 'PURCHASE')`,
        })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, metaA)),
    );
    expect(totals).toEqual({ conversions: null, purchases: "5.000000" });
  });
});
