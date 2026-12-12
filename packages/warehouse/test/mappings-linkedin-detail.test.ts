// LinkedIn creatives (ADR 0035): ad rows with no ad group, their names, formats and landing pages,
// conversions per creative, video depth null where nothing played, campaign groups on campaigns,
// and each workspace's rows to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaigns,
  adDaily,
  adDetailActionDaily,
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

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const creative = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "600000001",
  creativeId: "70001",
  creativeName: "Demo Video Ad",
  adStatus: "ACTIVE",
  adType: "VIDEO",
  finalUrl: "https://shop.example.com/demo",
  impressions: 900,
  clicks: 6,
  spend: "12.5",
  currency: "USD",
  videoViews: 300,
  videoP25: 200,
  videoP50: 120,
  videoP75: 80,
  videoP100: 50,
  ...over,
});
const action = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "600000001",
  creativeId: "70001",
  actionType: "one_click_leads",
  conversions: "3",
  conversionsValue: "0",
  currency: "USD",
  ...over,
});

describe("linkedin creative mappings", () => {
  it("loads a creative's day with no ad group, and its video depth", () => {
    const [row] = mappings.linkedinCreativeReport.map(
      mappings.linkedinCreativeReportDaily.parse(creative()),
      ctx,
    );
    expect(row).toMatchObject({
      campaignId: "600000001",
      adGroupId: null,
      adId: "70001",
      spend: "12.5",
      conversions: null,
      videoViews: 300,
      videoP25: "200",
      videoP100: "50",
    });
  });

  it("keeps video depth null on a creative that played no video", () => {
    const [row] = mappings.linkedinCreativeReport.map(
      mappings.linkedinCreativeReportDaily.parse(
        creative({
          adType: "TEXT_AD",
          videoViews: 0,
          videoP25: 0,
          videoP50: 0,
          videoP75: 0,
          videoP100: 0,
        }),
      ),
      ctx,
    );
    expect(row).toMatchObject({
      videoViews: 0,
      videoP25: null,
      videoP50: null,
      videoP75: null,
      videoP100: null,
    });
  });

  it("keeps a video creative's zeros: video nobody watched", () => {
    const [row] = mappings.linkedinCreativeReport.map(
      mappings.linkedinCreativeReportDaily.parse(
        creative({ videoViews: 0, videoP25: 0, videoP50: 0, videoP75: 0, videoP100: 0 }),
      ),
      ctx,
    );
    expect(row).toMatchObject({ videoViews: 0, videoP25: "0", videoP100: "0" });
  });

  it("names the creative's ad with its format, status and landing page", () => {
    const [dim] =
      mappings.linkedinCreativeReport.dimension?.map(
        mappings.linkedinCreativeReportDaily.parse(
          creative({ adStatus: undefined, finalUrl: undefined }),
        ),
        ctx,
      ) ?? [];
    expect(dim).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      adId: "70001",
      campaignId: "600000001",
      adGroupId: null,
      name: "Demo Video Ad",
      status: null,
      adType: "VIDEO",
      finalUrl: null,
    });
  });

  it("keeps a campaign's group on its campaign", () => {
    const [dim] =
      mappings.linkedinCampaignReport.dimension?.map(
        mappings.linkedinCampaignReportDaily.parse({
          date: "2026-03-01",
          campaignId: "600000001",
          campaignName: "Demo Campaign 1",
          campaignGroup: "Demo Group A",
          impressions: 1,
          clicks: 0,
          spend: "0",
          currency: "USD",
        }),
        ctx,
      ) ?? [];
    expect(dim).toMatchObject({ campaignGroup: "Demo Group A" });
  });

  it("classifies a creative's conversions as the campaign's are", () => {
    const [row] = mappings.linkedinCreativeActions.map(
      mappings.linkedinCreativeActionsDaily.parse(action()),
      ctx,
    );
    expect(row).toMatchObject({
      adGroupId: null,
      adId: "70001",
      actionId: "one_click_leads",
      actionCategory: "SUBMIT_LEAD_FORM",
    });
  });
});

describe.runIf(adminUrl)("linkedin creative mappings, loaded", () => {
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
    db = await migratedDatabase("backcast_wh_linkedin_detail");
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

  it("loads creatives and replaces them on restatement", async () => {
    const key = ["campaignId", "creativeId"];
    await land(A, linkedinA, "creative_report_daily", key, [
      creative(),
      creative({ creativeId: "70002", creativeName: "Text ad 70002", adType: "TEXT_AD" }),
    ]);
    expect(
      await land(A, linkedinA, "creative_report_daily", key, [creative({ spend: "13" })]),
    ).toBe(1);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ ad: adDaily.adId, group: adDaily.adGroupId, spend: adDaily.spend })
        .from(adDaily)
        .where(eq(adDaily.connectionId, linkedinA)),
    );
    expect(facts).toEqual([{ ad: "70001", group: null, spend: "13.000000" }]);
    const named = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ ad: ads.adId, name: ads.name, type: ads.adType, url: ads.finalUrl })
        .from(ads)
        .where(eq(ads.connectionId, linkedinA))
        .orderBy(asc(ads.adId)),
    );
    expect(named).toEqual([
      { ad: "70001", name: "Demo Video Ad", type: "VIDEO", url: "https://shop.example.com/demo" },
      { ad: "70002", name: "Text ad 70002", type: "TEXT_AD", url: "https://shop.example.com/demo" },
    ]);
  });

  it("loads a creative's conversions with no ad group", async () => {
    expect(
      await land(
        A,
        linkedinA,
        "creative_actions_daily",
        ["campaignId", "creativeId", "actionType"],
        [action(), action({ actionType: "external_website_conversions", conversionsValue: "90" })],
      ),
    ).toBe(2);
    const rows = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          ad: adDetailActionDaily.adId,
          group: adDetailActionDaily.adGroupId,
          action: adDetailActionDaily.actionId,
          category: adDetailActionDaily.actionCategory,
        })
        .from(adDetailActionDaily)
        .where(eq(adDetailActionDaily.connectionId, linkedinA))
        .orderBy(asc(adDetailActionDaily.actionId)),
    );
    expect(rows).toEqual([
      { ad: "70001", group: null, action: "external_website_conversions", category: "DEFAULT" },
      { ad: "70001", group: null, action: "one_click_leads", category: "SUBMIT_LEAD_FORM" },
    ]);
  });

  it("keeps a campaign's group as it loads", async () => {
    await land(
      A,
      linkedinA,
      "campaign_report_daily",
      ["campaignId"],
      [
        {
          date: "2026-03-01",
          campaignId: "600000001",
          campaignName: "Demo Campaign 1",
          campaignGroup: "Demo Group A",
          impressions: 1,
          clicks: 0,
          spend: "0",
          currency: "USD",
        },
      ],
    );
    const groups = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ group: adCampaigns.campaignGroup })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, linkedinA)),
    );
    expect(groups).toEqual([{ group: "Demo Group A" }]);
  });

  it("keeps each workspace's creatives to itself", async () => {
    await land(
      B,
      linkedinB,
      "creative_report_daily",
      ["campaignId", "creativeId"],
      [creative({ creativeName: "Bravo creative" })],
    );
    await land(
      B,
      linkedinB,
      "creative_actions_daily",
      ["campaignId", "creativeId", "actionType"],
      [action()],
    );
    const seen = (ws: string) =>
      c.tenant.withWorkspace(ws, async (tx) => ({
        ads: await tx
          .select({ conn: ads.connectionId, name: ads.name })
          .from(ads)
          .orderBy(asc(ads.adId)),
        facts: (await tx.select({ conn: adDaily.connectionId }).from(adDaily)).length,
        actions: (
          await tx.select({ conn: adDetailActionDaily.connectionId }).from(adDetailActionDaily)
        ).length,
      }));
    expect(await seen(B)).toEqual({
      ads: [{ conn: linkedinB, name: "Bravo creative" }],
      facts: 1,
      actions: 1,
    });
    const a = await seen(A);
    expect(a.ads.every((r) => r.conn === linkedinA)).toBe(true);
    expect(a.facts).toBe(1);
    expect(a.actions).toBe(2);
  });
});
