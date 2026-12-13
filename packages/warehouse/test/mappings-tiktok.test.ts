// The TikTok Ads mappings: exact money, categories and names, and a load of rows into the same ad
// tables as Google and Meta, each workspace's to itself.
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "1800000000000000001",
  campaignName: "Demo Campaign 1",
  objective: "CONVERSIONS",
  impressions: 5120,
  clicks: 143,
  spend: "87.425",
  currency: "USD",
  videoPlays: 900,
  likes: 12,
  videoWatched2s: 610,
  videoWatched6s: 320,
  videoViewsP100: 95,
  ...over,
});

describe("tiktok mappings", () => {
  it("loads spend exactly and leaves campaign conversions empty", () => {
    const [row] = mappings.tiktokCampaignReport.map(
      mappings.tiktokCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "1800000000000000001",
      sourceTz: "America/Denver",
      currency: "USD",
      impressions: 5120,
      clicks: 143,
      spend: "87.425",
      conversions: null,
      conversionsValue: null,
      // Engagement counts (ADR 0023); one the row doesn't carry is null, never zero.
      videoViews: 900,
      likes: 12,
      comments: null,
      shares: null,
      follows: null,
      engagements: null,
      // Watch depth (ADR 0035).
      videoViews2s: 610,
      videoViews6s: 320,
      // Landed before the quartiles were read: they fill on the next backfill.
      videoP25: null,
      videoP50: null,
      videoP75: null,
      videoP100: "95",
      runId: "run",
    });
  });

  it("loads a row landed before the engagement counts with them null", () => {
    const {
      videoViews: _v,
      videoPlays: _p,
      likes: _l,
      engagements: _e,
      videoWatched2s: _2,
      videoWatched6s: _6,
      videoViewsP100: _100,
      ...older
    } = report() as Record<string, unknown>;
    const [row] = mappings.tiktokCampaignReport.map(
      mappings.tiktokCampaignReportDaily.parse(older),
      ctx,
    );
    expect(row).toMatchObject({
      videoViews: null,
      likes: null,
      engagements: null,
      videoViews2s: null,
      videoP100: null,
    });
  });

  it("refuses rows that drift from the TikTok shape", () => {
    expect(mappings.tiktokCampaignReportDaily.safeParse(report({ spend: 87.4 })).success).toBe(
      false,
    );
    expect(mappings.tiktokCampaignReportDaily.safeParse(report({ clicks: "143" })).success).toBe(
      false,
    );
  });

  it("names a campaign TikTok can't name by its id", () => {
    const [dim] =
      mappings.tiktokCampaignReport.dimension?.map(
        mappings.tiktokCampaignReportDaily.parse(
          report({ campaignName: "", objective: undefined }),
        ),
        ctx,
      ) ?? [];
    expect(dim).toMatchObject({
      name: "TikTok campaign 1800000000000000001",
      campaignType: null,
    });
  });

  it("counts website purchases as purchases, and nothing else", () => {
    expect(mappings.tiktokActionCategory("complete_payment")).toBe("PURCHASE");
    // Each ad group's optimization event overlaps purchases: never counted as one.
    expect(mappings.tiktokActionCategory("conversion")).toBe("DEFAULT");
    expect(mappings.tiktokActionCategory("constructor")).toBe("DEFAULT");
    expect(mappings.tiktokActionName("complete_payment")).toBe("Purchases (website)");
    expect(mappings.tiktokActionName("toString")).toBe("toString");
  });
});

describe.runIf(adminUrl)("tiktok mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const tiktokA = randomUUID();
  const tiktokB = randomUUID();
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
    const load = mappings.windowLoaderFor("tiktok-ads", stream);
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
    db = await migratedDatabase("backcast_wh_tiktok_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", tiktokA],
      [B, "bravo", tiktokB],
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
          provider: "tiktok-ads",
          externalAccountId: `${slug}-tiktok`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts, names and objectives", async () => {
    expect(
      await land(
        A,
        tiktokA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "10" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ date: adCampaignDaily.date, spend: adCampaignDaily.spend })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, tiktokA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "87.425000" },
      { date: "2026-03-02", spend: "10.000000" },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: adCampaigns.name, type: adCampaigns.campaignType })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, tiktokA)),
    );
    expect(names).toEqual([{ name: "Demo Campaign 1", type: "CONVERSIONS" }]);
  });

  it("loads conversions by type, with purchases classified and named", async () => {
    const action = (actionType: string, conversions: string, conversionsValue: string) => ({
      date: "2026-03-01",
      campaignId: "1800000000000000001",
      actionType,
      conversions,
      conversionsValue,
      currency: "USD",
    });
    expect(
      await land(
        A,
        tiktokA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("complete_payment", "3", "120.50"), action("conversion", "5", "0")],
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
        .where(eq(adConversionActionDaily.connectionId, tiktokA))
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      {
        action: "complete_payment",
        category: "PURCHASE",
        value: "120.500000",
        name: "Purchases (website)",
      },
      {
        action: "conversion",
        category: "DEFAULT",
        value: "0.000000",
        name: "Conversions (optimization events)",
      },
    ]);
  });

  it("keeps each workspace's TikTok rows to itself", async () => {
    await land(
      B,
      tiktokB,
      "campaign_report_daily",
      ["campaignId"],
      [report({ campaignName: "Bravo campaign" })],
    );
    const seen = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) =>
        tx.select({ conn: adCampaigns.connectionId, name: adCampaigns.name }).from(adCampaigns),
      );
    expect(await seen(A)).toEqual([{ conn: tiktokA, name: "Demo Campaign 1" }]);
    expect(await seen(B)).toEqual([{ conn: tiktokB, name: "Bravo campaign" }]);
  });
});
