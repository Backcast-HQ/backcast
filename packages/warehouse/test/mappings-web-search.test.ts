// The GA4 and Search Console mappings: exact position times impressions, the folded tail, and a
// load of real rows.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  searchDeviceDaily,
  searchQueryDaily,
  webGeoDaily,
  webKeyEventDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, multiplyDecimal, rawDestination } from "../src/index.ts";

const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/Los_Angeles",
};

describe("multiplyDecimal", () => {
  it("multiplies exactly, keeping every digit", () => {
    expect(multiplyDecimal("18.25", 3)).toBe("54.75");
    expect(multiplyDecimal("18.523809523809526", 21)).toBe("389.000000000000046");
    expect(multiplyDecimal("1.2", 0)).toBe("0");
    expect(multiplyDecimal("-0.5", 3)).toBe("-1.5");
    expect(multiplyDecimal("7", 1000000)).toBe("7000000");
    expect(multiplyDecimal("0.10", 10n)).toBe("1");
  });

  it("refuses anything inexact", () => {
    expect(() => multiplyDecimal("1e3", 2)).toThrow();
    expect(() => multiplyDecimal("1.5", 1.5)).toThrow();
  });
});

describe("web and search mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("stores position times impressions, so average position is a ratio of sums", () => {
    const [row] = mappings.gscDevices.map(
      mappings.searchByDeviceDaily.parse({
        date: "2026-03-01",
        device: "MOBILE",
        clicks: 4,
        impressions: 300,
        position: "12.3",
      }),
      ctx,
    );
    expect(row).toMatchObject({ positionImpressions: "3690", sourceTz: "America/Los_Angeles" });
  });

  it("dates every row in Pacific time, whatever zone the load passes", () => {
    const row = mappings.searchByDeviceDaily.parse({
      date: "2026-03-01",
      device: "DESKTOP",
      clicks: 0,
      impressions: 1,
      position: "1",
    });
    expect(
      mappings.gscDevices.map(row, { ...ctx, sourceTz: "America/New_York" })[0]?.sourceTz,
    ).toBe(mappings.GSC_TZ);
  });

  it("refuses a position below 1 where there are impressions", () => {
    const device = (position: string, impressions = 10) =>
      mappings.searchByDeviceDaily.safeParse({
        date: "2026-03-01",
        device: "MOBILE",
        clicks: 0,
        impressions,
        position,
      }).success;
    for (const bad of ["0", "0.5", "-3.0", "0.0"]) expect(device(bad), bad).toBe(false);
    for (const good of ["1", "1.0", "18.523809523809526", "100"])
      expect(device(good), good).toBe(true);
    expect(device("0", 0)).toBe(true);
  });

  it("stores GA4's (not set) place as null, and a country as its code", () => {
    const geo = (countryId: string, region: string) =>
      mappings.ga4Geo.map(
        mappings.geoDaily.parse({
          date: "2026-03-01",
          countryId,
          region,
          channelGroup: "Paid Search",
          sessions: 10,
          engagedSessions: 6,
          screenPageViews: 20,
          keyEvents: "1",
          totalRevenue: "12.50",
          userEngagementSeconds: 300,
          currency: "USD",
        }),
        ctx,
      )[0];
    expect(geo("US", "California")).toMatchObject({ countryCode: "US", region: "California" });
    expect(geo("(not set)", "(not set)")).toMatchObject({ countryCode: null, region: null });
    expect(geo("US", "(not set)")).toMatchObject({ countryCode: "US", region: null });
    expect(geo("(not set)", "Lagos")).toMatchObject({ countryCode: null, region: null });
    expect(() => geo("United States", "California")).toThrow();
  });

  it("flags the folded tail, apart from a real search for (other)", () => {
    const query = (kind: string, q: string) =>
      mappings.searchByQueryDaily.safeParse({
        date: "2026-03-01",
        kind,
        query: q,
        clicks: 0,
        impressions: 1,
        position: "1",
      });
    expect(query("other", "beans").success).toBe(false);
    const folded = query("other", "(other)");
    const real = query("query", "(other)");
    if (!folded.success || !real.success) throw new Error("expected both to parse");
    expect(mappings.gscQueries.map(folded.data, ctx)[0]?.folded).toBe(true);
    expect(mappings.gscQueries.map(real.data, ctx)[0]?.folded).toBe(false);
  });
});

describe.runIf(adminUrl)("web and search mappings, loaded", () => {
  const ws = randomUUID();
  const ga4 = randomUUID();
  const gsc = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const landAndLoad = async (
    conn: string,
    provider: string,
    stream: string,
    key: string[],
    rows: object[],
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor(provider, stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: provider === "gsc" ? "America/Los_Angeles" : "America/New_York",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_web_search_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      for (const [id, provider] of [
        [ga4, "ga4"],
        [gsc, "gsc"],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId: brand,
          provider,
          externalAccountId: `alpha-${provider}`,
          name: "alpha",
        });
      }
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads GA4 sessions and key events, refunds included", async () => {
    const session = (date: string, revenue: string) => ({
      date,
      channelGroup: "Organic Search",
      source: "google",
      medium: "organic",
      sessions: 100,
      engagedSessions: 60,
      screenPageViews: 320,
      keyEvents: "3",
      totalRevenue: revenue,
      userEngagementSeconds: 4500,
      currency: "USD",
    });
    const rows = [session("2026-03-01", "120.50"), session("2026-03-02", "-30.00")];
    expect(
      await landAndLoad(
        ga4,
        "ga4",
        "sessions_by_channel_daily",
        ["channelGroup", "source", "medium"],
        rows,
      ),
    ).toBe(2);
    const events = [
      { date: "2026-03-01", channelGroup: "Organic Search", eventName: "purchase", keyEvents: "2" },
      { date: "2026-03-01", channelGroup: "Organic Search", eventName: "sign_up", keyEvents: "1" },
    ];
    expect(
      await landAndLoad(ga4, "ga4", "key_events_daily", ["channelGroup", "eventName"], events),
    ).toBe(2);
    const [totals] = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          revenue: sql<string>`sum(${webSessionsDaily.totalRevenue})`,
          engagement: sql<string>`sum(${webSessionsDaily.engagedSessions})::numeric / sum(${webSessionsDaily.sessions})`,
          purchases: sql<string>`(select sum(key_events) from wh.web_key_event_daily where event_name = 'purchase')`,
        })
        .from(webSessionsDaily),
    );
    expect(totals).toEqual({
      revenue: "90.500000",
      engagement: "0.60000000000000000000",
      purchases: "2.000000",
    });
    expect(
      await c.tenant.withWorkspace(ws, (tx) => tx.select().from(webKeyEventDaily)),
    ).toHaveLength(2);
  });

  it("loads GA4 sessions by place, an unknown place as null", async () => {
    const place = (countryId: string, region: string, sessions: number) => ({
      date: "2026-03-01",
      countryId,
      region,
      channelGroup: "Organic Search",
      sessions,
      engagedSessions: 0,
      screenPageViews: sessions,
      keyEvents: "0",
      totalRevenue: "0",
      userEngagementSeconds: 0,
      currency: "USD",
    });
    const rows = [
      place("US", "California", 60),
      place("US", "Texas", 30),
      place("(not set)", "(not set)", 10),
    ];
    expect(
      await landAndLoad(ga4, "ga4", "geo_daily", ["countryId", "region", "channelGroup"], rows),
    ).toBe(3);
    const stored = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          country: webGeoDaily.countryCode,
          region: webGeoDaily.region,
          sessions: webGeoDaily.sessions,
        })
        .from(webGeoDaily)
        .orderBy(asc(webGeoDaily.sessions)),
    );
    expect(stored).toEqual([
      { country: null, region: null, sessions: 10 },
      { country: "US", region: "Texas", sessions: 30 },
      { country: "US", region: "California", sessions: 60 },
    ]);
  });

  it("loads Search Console devices and queries, with average position as a ratio of sums", async () => {
    const devices = [
      { date: "2026-03-01", device: "MOBILE", clicks: 10, impressions: 300, position: "10.0" },
      { date: "2026-03-01", device: "DESKTOP", clicks: 5, impressions: 100, position: "2.0" },
    ];
    expect(await landAndLoad(gsc, "gsc", "search_by_device_daily", ["device"], devices)).toBe(2);
    const [position] = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          avg: sql<string>`round(sum(${searchDeviceDaily.positionImpressions}) / sum(${searchDeviceDaily.impressions}), 2)`,
        })
        .from(searchDeviceDaily),
    );
    // (10 × 300 + 2 × 100) / 400, not the average of 10 and 2.
    expect(position?.avg).toBe("8.00");

    const queries = [
      {
        date: "2026-03-01",
        kind: "query",
        query: "(other)",
        clicks: 1,
        impressions: 2,
        position: "3",
      },
      {
        date: "2026-03-01",
        kind: "other",
        query: "(other)",
        clicks: 4,
        impressions: 90,
        position: "21.5",
      },
    ];
    expect(await landAndLoad(gsc, "gsc", "search_by_query_daily", ["kind", "query"], queries)).toBe(
      2,
    );
    const stored = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ folded: searchQueryDaily.folded, pi: searchQueryDaily.positionImpressions })
        .from(searchQueryDaily)
        .orderBy(asc(searchQueryDaily.folded)),
    );
    expect(stored).toEqual([
      { folded: false, pi: "6.000000" },
      { folded: true, pi: "1935.000000" },
    ]);
  });
});
