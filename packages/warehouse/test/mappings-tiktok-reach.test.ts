// tiktok-ads's reach into wh.ad_reach (ADR 0035): weeks and months, per campaign and for the account
// (no campaign), each stream restating only its own period, and each workspace's rows its own.
import { randomUUID } from "node:crypto";
import { adReach, brands, connect, connections, workspaces, type Connection } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/New_York" };

describe("tiktok-ads reach mappings", () => {
  it("stores a campaign's week and the account's month, with no campaign for the account", () => {
    const [week] = mappings.tiktokReachWeekly.map(
      mappings.reachPeriodRow.parse({
        date: "2026-11-23",
        campaignId: "1800000000000000001",
        reach: 4000,
        impressions: 9000,
      }),
      ctx,
    );
    expect(week).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      period: "week",
      date: "2026-11-23",
      campaignId: "1800000000000000001",
      sourceTz: "America/New_York",
      reach: 4000,
      impressions: 9000,
      runId: "run",
    });
    const [month] = mappings.tiktokReachMonthly.map(
      mappings.reachPeriodRow.parse({
        date: "2026-11-01",
        campaignId: "",
        reach: 5100,
        impressions: 11600,
      }),
      ctx,
    );
    expect(month).toMatchObject({ period: "month", campaignId: null });
  });

  it("refuses reach that isn't a whole count", () => {
    expect(
      mappings.reachPeriodRow.safeParse({
        date: "2026-11-23",
        campaignId: "",
        reach: "4000",
        impressions: 1,
      }).success,
    ).toBe(false);
  });
});

describe.runIf(adminUrl)("tiktok-ads reach mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const tiktokA = randomUUID();
  const tiktokB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const land = async (
    ws: string,
    conn: string,
    stream: string,
    window: { from: string; to: string },
    rows: object[],
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: ["campaignId"] }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("tiktok-ads", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/New_York",
    });
  };
  const stored = (ws: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          conn: adReach.connectionId,
          period: adReach.period,
          start: adReach.date,
          campaign: adReach.campaignId,
          reach: adReach.reach,
        })
        .from(adReach)
        .orderBy(asc(adReach.period), asc(adReach.date), asc(adReach.campaignId)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_tiktok_reach");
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
          reportingTimeZone: "America/New_York",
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

  it("loads weeks and months side by side, and restates a week alone", async () => {
    await land(A, tiktokA, "reach_monthly", { from: "2026-10-01", to: "2026-11-30" }, [
      { date: "2026-11-01", campaignId: "", reach: 5100, impressions: 11600 },
    ]);
    await land(A, tiktokA, "reach_weekly", { from: "2026-11-16", to: "2026-11-29" }, [
      { date: "2026-11-16", campaignId: "1800000000000000001", reach: 3900, impressions: 8800 },
      { date: "2026-11-23", campaignId: "1800000000000000001", reach: 4000, impressions: 9000 },
    ]);
    // The next day's run restates the weeks: the month stays.
    expect(
      await land(A, tiktokA, "reach_weekly", { from: "2026-11-16", to: "2026-11-29" }, [
        { date: "2026-11-23", campaignId: "1800000000000000001", reach: 4100, impressions: 9200 },
      ]),
    ).toBe(1);
    expect(await stored(A)).toEqual([
      { conn: tiktokA, period: "month", start: "2026-11-01", campaign: null, reach: 5100 },
      {
        conn: tiktokA,
        period: "week",
        start: "2026-11-23",
        campaign: "1800000000000000001",
        reach: 4100,
      },
    ]);
  });

  it("keeps each workspace's reach to itself", async () => {
    await land(B, tiktokB, "reach_weekly", { from: "2026-11-23", to: "2026-11-29" }, [
      { date: "2026-11-23", campaignId: "", reach: 77, impressions: 90 },
    ]);
    expect(await stored(B)).toEqual([
      { conn: tiktokB, period: "week", start: "2026-11-23", campaign: null, reach: 77 },
    ]);
    expect((await stored(A)).every((r) => r.conn === tiktokA)).toBe(true);
    const crossed = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(adReach).where(eq(adReach.connectionId, tiktokB)),
    );
    expect(crossed).toEqual([]);
  });
});
