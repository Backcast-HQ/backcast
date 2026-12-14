// The Choozle mappings: exact money, pixel actions and their names, and a load of rows into the
// same ad tables as Google and Meta, each workspace's to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "9001",
  campaignName: "Demo Display",
  impressions: 6500,
  clicks: 13,
  spend: "19.83",
  currency: "USD",
  // Kept in raw, not loaded: auctions entered aren't an ad table column.
  impressionsBidOn: 19000,
  ...over,
});

describe("choozle mappings", () => {
  it("loads spend exactly and leaves campaign conversions empty", () => {
    const [row] = mappings.choozleCampaignReport.map(
      mappings.choozleCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "9001",
      sourceTz: "UTC",
      currency: "USD",
      impressions: 6500,
      clicks: 13,
      spend: "19.83",
      conversions: null,
      conversionsValue: null,
      runId: "run",
    });
  });

  it("refuses rows that drift from the connector's shape", () => {
    expect(mappings.choozleCampaignReportDaily.safeParse(report({ spend: 19.83 })).success).toBe(
      false,
    );
    expect(mappings.choozleCampaignReportDaily.safeParse(report({ clicks: "13" })).success).toBe(
      false,
    );
  });

  it("names a campaign Choozle sends no name for by its id", () => {
    const [dim] =
      mappings.choozleCampaignReport.dimension?.map(
        mappings.choozleCampaignReportDaily.parse(report({ campaignName: "" })),
        ctx,
      ) ?? [];
    expect(dim).toMatchObject({ name: "Choozle campaign 9001", campaignType: null });
  });

  it("names each pixel and attribution, and counts none as a purchase", () => {
    expect(mappings.choozleActionName("pixel_2_post_view")).toBe("Conversion pixel 2 (post-view)");
    expect(mappings.choozleActionName("pixel_1_post_click")).toBe(
      "Conversion pixel 1 (post-click)",
    );
    expect(mappings.choozleActionName("toString")).toBe("toString");
    expect(mappings.choozleActionCategory("pixel_1_post_click")).toBe("DEFAULT");
  });
});

describe.runIf(adminUrl)("choozle mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const choozleA = randomUUID();
  const choozleB = randomUUID();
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
    const load = mappings.windowLoaderFor("choozle", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: march,
      runId: randomUUID(),
      sourceTz: "UTC",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_choozle_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", choozleA],
      [B, "bravo", choozleB],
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
          provider: "choozle",
          externalAccountId: `${slug}-choozle`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts and names", async () => {
    expect(
      await land(
        A,
        choozleA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "0.3" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ date: adCampaignDaily.date, spend: adCampaignDaily.spend })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, choozleA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "19.830000" },
      { date: "2026-03-02", spend: "0.300000" },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: adCampaigns.name, type: adCampaigns.campaignType })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, choozleA)),
    );
    expect(names).toEqual([{ name: "Demo Display", type: null }]);
  });

  it("loads conversions by pixel and attribution, named", async () => {
    const action = (actionType: string, conversions: string, conversionsValue: string) => ({
      date: "2026-03-01",
      campaignId: "9001",
      actionType,
      conversions,
      conversionsValue,
      currency: "USD",
    });
    expect(
      await land(
        A,
        choozleA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("pixel_1_post_click", "1", "40"), action("pixel_2_post_view", "3", "15.6")],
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
        .where(eq(adConversionActionDaily.connectionId, choozleA))
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      {
        action: "pixel_1_post_click",
        category: "DEFAULT",
        value: "40.000000",
        name: "Conversion pixel 1 (post-click)",
      },
      {
        action: "pixel_2_post_view",
        category: "DEFAULT",
        value: "15.600000",
        name: "Conversion pixel 2 (post-view)",
      },
    ]);
  });

  it("keeps each workspace's Choozle rows to itself", async () => {
    await land(
      B,
      choozleB,
      "campaign_report_daily",
      ["campaignId"],
      [report({ campaignName: "Bravo campaign" })],
    );
    const seen = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) =>
        tx.select({ conn: adCampaigns.connectionId, name: adCampaigns.name }).from(adCampaigns),
      );
    expect(await seen(A)).toEqual([{ conn: choozleA, name: "Demo Display" }]);
    expect(await seen(B)).toEqual([{ conn: choozleB, name: "Bravo campaign" }]);
  });
});
