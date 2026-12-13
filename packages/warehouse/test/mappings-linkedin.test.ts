// The LinkedIn Ads mappings: exact money, categories and names, and a load of rows into the same ad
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "600000001",
  campaignName: "Demo Campaign 1",
  objective: "WEBSITE_CONVERSION",
  impressions: 5120,
  clicks: 143,
  spend: "87.425",
  currency: "USD",
  videoViews: 900,
  likes: 12,
  engagements: 180,
  landingPageClicks: 97,
  ...over,
});

describe("linkedin mappings", () => {
  it("loads spend exactly and leaves campaign conversions empty", () => {
    const [row] = mappings.linkedinCampaignReport.map(
      mappings.linkedinCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "600000001",
      sourceTz: "UTC",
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
      engagements: 180,
      // Landing page clicks are LinkedIn's link clicks (ADR 0035).
      linkClicks: 97,
      // Read before the quartiles were: null, never zero.
      videoP25: null,
      videoP50: null,
      videoP75: null,
      videoP100: null,
      runId: "run",
    });
  });

  it("loads a row landed before the engagement counts with them null", () => {
    const {
      videoViews: _v,
      videoPlays: _p,
      likes: _l,
      engagements: _e,
      landingPageClicks: _c,
      ...older
    } = report() as Record<string, unknown>;
    const [row] = mappings.linkedinCampaignReport.map(
      mappings.linkedinCampaignReportDaily.parse(older),
      ctx,
    );
    expect(row).toMatchObject({
      videoViews: null,
      likes: null,
      engagements: null,
      linkClicks: null,
    });
  });

  it("refuses rows that drift from the LinkedIn shape", () => {
    expect(mappings.linkedinCampaignReportDaily.safeParse(report({ spend: 87.4 })).success).toBe(
      false,
    );
    expect(mappings.linkedinCampaignReportDaily.safeParse(report({ clicks: "143" })).success).toBe(
      false,
    );
  });

  it("names a campaign LinkedIn can't name by its id", () => {
    const [dim] =
      mappings.linkedinCampaignReport.dimension?.map(
        mappings.linkedinCampaignReportDaily.parse(
          report({ campaignName: "", objective: undefined }),
        ),
        ctx,
      ) ?? [];
    expect(dim).toMatchObject({
      name: "LinkedIn campaign 600000001",
      campaignType: null,
    });
  });

  it("counts Lead Gen Form leads as leads, and website conversions as no purchase", () => {
    expect(mappings.linkedinActionCategory("one_click_leads")).toBe("SUBMIT_LEAD_FORM");
    // Every Insight Tag conversion summed, whatever its kind: never counted as a purchase.
    expect(mappings.linkedinActionCategory("external_website_conversions")).toBe("DEFAULT");
    expect(mappings.linkedinActionCategory("constructor")).toBe("DEFAULT");
    expect(mappings.linkedinActionName("one_click_leads")).toBe("Leads (Lead Gen Forms)");
    expect(mappings.linkedinActionName("toString")).toBe("toString");
  });
});

describe.runIf(adminUrl)("linkedin mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const linkedinA = randomUUID();
  const linkedinB = randomUUID();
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
    const load = mappings.windowLoaderFor("linkedin-ads", stream);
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
    db = await migratedDatabase("backcast_wh_linkedin_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", linkedinA],
      [B, "bravo", linkedinB],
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
          provider: "linkedin-ads",
          externalAccountId: `${slug}-linkedin`,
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
        linkedinA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "10" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ date: adCampaignDaily.date, spend: adCampaignDaily.spend })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, linkedinA))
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
        .where(eq(adCampaigns.connectionId, linkedinA)),
    );
    expect(names).toEqual([{ name: "Demo Campaign 1", type: "WEBSITE_CONVERSION" }]);
  });

  it("loads conversions by type, with leads classified and named", async () => {
    const action = (actionType: string, conversions: string, conversionsValue: string) => ({
      date: "2026-03-01",
      campaignId: "600000001",
      actionType,
      conversions,
      conversionsValue,
      currency: "USD",
    });
    expect(
      await land(
        A,
        linkedinA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [
          action("external_website_conversions", "3", "120.50"),
          action("one_click_leads", "5", "0"),
        ],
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
        .where(eq(adConversionActionDaily.connectionId, linkedinA))
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      {
        action: "external_website_conversions",
        category: "DEFAULT",
        value: "120.500000",
        name: "Website conversions (Insight Tag)",
      },
      {
        action: "one_click_leads",
        category: "SUBMIT_LEAD_FORM",
        value: "0.000000",
        name: "Leads (Lead Gen Forms)",
      },
    ]);
  });

  it("keeps each workspace's LinkedIn rows to itself", async () => {
    await land(
      B,
      linkedinB,
      "campaign_report_daily",
      ["campaignId"],
      [report({ campaignName: "Bravo campaign" })],
    );
    const seen = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) =>
        tx.select({ conn: adCampaigns.connectionId, name: adCampaigns.name }).from(adCampaigns),
      );
    expect(await seen(A)).toEqual([{ conn: linkedinA, name: "Demo Campaign 1" }]);
    expect(await seen(B)).toEqual([{ conn: linkedinB, name: "Bravo campaign" }]);
  });
});
