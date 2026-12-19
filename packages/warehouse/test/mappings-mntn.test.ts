// The MNTN mapping: exact money, clicks null when MNTN doesn't offer them and 0 when it reports 0,
// First Touch conversions on the campaign rows, VAST quartiles as video depth, raw-only columns
// left out, and a load into the same ad tables as Google and Meta, each workspace's to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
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

const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/New_York",
};
const row = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "501",
  campaignName: "Demo CTV",
  impressions: 20000,
  clicks: null,
  spend: "640.5",
  currency: "USD",
  conversions: "3",
  conversionsValue: "193.5",
  viewThroughConversions: 2,
  videoP25: 19600,
  videoP50: 19200,
  videoP75: 18800,
  videoP100: 18400,
  // Kept in raw, not loaded: no catalog input reads them yet.
  visits: 42,
  lastTouchConversions: "1",
  lastTouchConversionsValue: "64.5",
  lastTouchViewConversions: 1,
  lastTouchVisits: 15,
  ...over,
});

describe("mntn mapping", () => {
  it("loads spend exactly, conversions on the campaign row, and clicks it isn't offered as null", () => {
    const [fact] = mappings.mntnCampaignPerformance.map(
      mappings.mntnCampaignPerformanceDaily.parse(row()),
      ctx,
    );
    expect(fact).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: "501",
      sourceTz: "America/New_York",
      currency: "USD",
      impressions: 20000,
      clicks: null,
      spend: "640.5",
      conversions: "3",
      conversionsValue: "193.5",
      viewThroughConversions: 2,
      videoP25: "19600",
      videoP50: "19200",
      videoP75: "18800",
      videoP100: "18400",
      runId: "run",
    });
  });

  it("keeps a 0 MNTN reports for clicks as 0, never null", () => {
    const [fact] = mappings.mntnCampaignPerformance.map(
      mappings.mntnCampaignPerformanceDaily.parse(row({ clicks: 0 })),
      ctx,
    );
    expect(fact?.clicks).toBe(0);
  });

  it("leaves conversions and video depth null where the advertiser isn't offered them", () => {
    const [fact] = mappings.mntnCampaignPerformance.map(
      mappings.mntnCampaignPerformanceDaily.parse(
        row({
          conversions: null,
          conversionsValue: null,
          viewThroughConversions: null,
          videoP25: null,
          videoP50: null,
          videoP75: null,
          videoP100: null,
        }),
      ),
      ctx,
    );
    expect(fact).toMatchObject({
      conversions: null,
      conversionsValue: null,
      viewThroughConversions: null,
      videoP25: null,
      videoP100: null,
    });
  });

  it("refuses rows that drift from the connector's shape", () => {
    const parse = (over: object) =>
      mappings.mntnCampaignPerformanceDaily.safeParse(row(over)).success;
    expect(parse({ spend: 640.5 })).toBe(false);
    expect(parse({ clicks: "3" })).toBe(false);
    expect(parse({ clicks: undefined })).toBe(false);
    expect(parse({ videoP25: 1.5 })).toBe(false);
  });

  it("names a campaign MNTN sends no name for by its id", () => {
    const [dim] =
      mappings.mntnCampaignPerformance.dimension?.map(
        mappings.mntnCampaignPerformanceDaily.parse(row({ campaignName: "" })),
        ctx,
      ) ?? [];
    expect(dim).toMatchObject({ name: "MNTN campaign 501", campaignType: null });
  });
});

describe.runIf(adminUrl)("mntn mapping, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const mntnA = randomUUID();
  const mntnB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const march = { from: "2026-03-01", to: "2026-03-02" };
  const stream = "campaign_performance_daily";
  const land = async (ws: string, conn: string, rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: ["campaignId"] }],
    }).replaceWindow(conn, stream, march, rows as never);
    const load = mappings.windowLoaderFor("mntn", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: march,
      runId: randomUUID(),
      sourceTz: "America/New_York",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_mntn_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", mntnA],
      [B, "bravo", mntnB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "mntn",
          externalAccountId: `${slug}-mntn`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts with null clicks, and names", async () => {
    expect(
      await land(A, mntnA, [row(), row({ date: "2026-03-02", spend: "0.3", clicks: 0 })]),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          date: adCampaignDaily.date,
          clicks: adCampaignDaily.clicks,
          spend: adCampaignDaily.spend,
          conversions: adCampaignDaily.conversions,
          views: adCampaignDaily.videoP100,
          sourceTz: adCampaignDaily.sourceTz,
        })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, mntnA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      {
        date: "2026-03-01",
        clicks: null,
        spend: "640.500000",
        conversions: "3.000000",
        views: "18400.000000",
        sourceTz: "America/New_York",
      },
      {
        date: "2026-03-02",
        clicks: 0,
        spend: "0.300000",
        conversions: "3.000000",
        views: "18400.000000",
        sourceTz: "America/New_York",
      },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: adCampaigns.name, type: adCampaigns.campaignType })
        .from(adCampaigns)
        .where(eq(adCampaigns.connectionId, mntnA)),
    );
    expect(names).toEqual([{ name: "Demo CTV", type: null }]);
  });

  it("keeps each workspace's MNTN rows to itself", async () => {
    await land(B, mntnB, [row({ campaignName: "Bravo campaign" })]);
    const seen = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) =>
        tx.select({ conn: adCampaigns.connectionId, name: adCampaigns.name }).from(adCampaigns),
      );
    expect(await seen(A)).toEqual([{ conn: mntnA, name: "Demo CTV" }]);
    expect(await seen(B)).toEqual([{ conn: mntnB, name: "Bravo campaign" }]);
  });
});
