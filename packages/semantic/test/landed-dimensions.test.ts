// The built-in dimensions of a source's own facts (ADR 0032) against a real database: GA4's
// channel group, source and medium, Search Console's device and query (read from its re-cut, the
// folded tail left out), "(not set)" as null, inputs whose source lacks the dimension answering
// null rather than 0, the wire schema, and tenant isolation.
import { randomUUID } from "node:crypto";
import { QueryRequest } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  searchDeviceDaily,
  searchQueryDaily,
  webKeyEventDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, QueryError, runQuery, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const ga4 = randomUUID();
const gsc = randomUUID();
const google = randomUUID();
const ga4B = randomUUID();
const gscB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const session = (
  workspaceId: string,
  connectionId: string,
  date: string,
  channelGroup: string,
  source: string,
  medium: string,
  sessions: number,
) => ({
  workspaceId,
  connectionId,
  date,
  channelGroup,
  source,
  medium,
  sourceTz: tz,
  currency: "USD",
  sessions,
  engagedSessions: 0,
  screenPageViews: 0,
  keyEvents: "0",
  totalRevenue: "0",
  userEngagementSeconds: 0,
  runId: run,
});
const searchMeasures = (impressions: number, clicks: number) => ({
  workspaceId: A,
  connectionId: gsc,
  date: "2026-03-02",
  sourceTz: tz,
  impressions,
  clicks,
  positionImpressions: String(impressions * 3),
  runId: run,
});

describe.runIf(adminUrl)("queries by a source's own dimensions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["sessions"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const pairs = (rows: { dimensions?: Record<string, string | null> }[], key: string) =>
    rows.map((r) => r.dimensions?.[key]);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_landed_dimensions");
    c = connect(db.appUrl, { max: 2 });
    for (const table of [
      "wh.web_sessions_daily",
      "wh.web_key_event_daily",
      "wh.search_device_daily",
      "wh.search_query_daily",
      "wh.ad_campaign_daily",
    ]) {
      await inA((tx) =>
        tx.execute(
          sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
        ),
      );
    }
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
        leadEvents: ["generate_lead"],
      });
      await tx.insert(connections).values(
        [
          [ga4, "ga4"],
          [gsc, "gsc"],
          [google, "google-ads"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx
        .insert(webSessionsDaily)
        .values([
          session(A, ga4, "2026-03-02", "Organic Search", "google", "organic", 100),
          session(A, ga4, "2026-03-02", "Paid Search", "google", "cpc", 40),
          session(A, ga4, "2026-03-02", "Unassigned", "(not set)", "(not set)", 10),
          session(A, ga4, "2026-03-03", "Organic Search", "google", "organic", 50),
        ]);
      await tx.insert(webKeyEventDaily).values(
        [
          ["Organic Search", 3],
          ["Paid Search", 2],
        ].map(([channelGroup, n]) => ({
          workspaceId: A,
          connectionId: ga4,
          date: "2026-03-02",
          channelGroup: String(channelGroup),
          eventName: "generate_lead",
          sourceTz: tz,
          keyEvents: String(n),
          runId: run,
        })),
      );
      await tx.insert(searchDeviceDaily).values([
        { ...searchMeasures(1000, 50), device: "DESKTOP" },
        { ...searchMeasures(500, 25), device: "MOBILE" },
      ]);
      await tx.insert(searchQueryDaily).values([
        { ...searchMeasures(600, 30), query: "shoes" },
        { ...searchMeasures(300, 20), query: "boots" },
        // The tail past the daily cap: no query, so never a group.
        { ...searchMeasures(600, 25), query: "(other)", folded: true },
      ]);
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: google,
        date: "2026-03-02",
        campaignId: "c1",
        sourceTz: tz,
        currency: "USD",
        impressions: 100,
        clicks: 10,
        spend: "25",
        runId: run,
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: brandB,
        name: "two",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [ga4B, "ga4"],
          [gscB, "gsc"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: B,
          id,
          brandId: brandB,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx
        .insert(webSessionsDaily)
        .values(session(B, ga4B, "2026-03-02", "Organic Search", "google", "organic", 7));
      // The same query and device as workspace A's, so only RLS tells them apart.
      const mine = { ...searchMeasures(9, 1), workspaceId: B, connectionId: gscB };
      await tx.insert(searchQueryDaily).values({ ...mine, query: "shoes" });
      await tx.insert(searchDeviceDaily).values({ ...mine, device: "MOBILE" });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits sessions by GA4's channel group, source and medium, (not set) as null", async () => {
    const byChannel = await query({ metrics: ["sessions", "spend"], groupBy: "web.channel_group" });
    expect(byChannel.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values])).toEqual([
      ["Organic Search", { sessions: "150", spend: null }],
      ["Paid Search", { sessions: "40", spend: null }],
      ["Unassigned", { sessions: "10", spend: null }],
    ]);
    expect(byChannel.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "spend",
      input: "spend",
      dimension: "web.channel_group",
    });
    const bySource = await query({ groupBy: "web.source" });
    expect(bySource.rows.map((r) => [r.dimensions?.["web.source"], r.values.sessions])).toEqual([
      ["google", "190"],
      [null, "10"],
    ]);
  });

  it("filters by medium, a day GA4 reported without it 0, not no data", async () => {
    const cpc = await query({
      filter: { dimension: "web.medium", values: ["cpc"] },
      granularity: "day",
    });
    expect(cpc.rows.map((r) => [r.from, r.values.sessions])).toEqual([
      ["2026-03-02", "40"],
      ["2026-03-03", "0"],
    ]);
    const both = await query({
      groupBy: "web.channel_group",
      filter: [
        { dimension: "web.source", values: ["google"] },
        { dimension: "platform", values: ["ga4"] },
      ],
    });
    expect(pairs(both.rows, "web.channel_group")).toEqual(["Organic Search", "Paid Search"]);
  });

  it("splits leads by channel group, not by source: key events land by channel only", async () => {
    const byChannel = await query({ metrics: ["leads"], groupBy: "web.channel_group" });
    expect(
      byChannel.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values.leads]),
    ).toEqual([
      ["Organic Search", "3"],
      ["Paid Search", "2"],
      // GA4 reported 03-02 for every channel: none of these is 0, not missing.
      ["Unassigned", "0"],
    ]);
    const bySource = await query({ metrics: ["leads", "sessions"], groupBy: "web.source" });
    expect(bySource.rows.map((r) => r.values.leads)).toEqual([null, null]);
    expect(bySource.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "leads",
      input: "leads",
      dimension: "web.source",
    });
  });

  it("reads Search Console's query re-cut only by query, leaving the folded tail out", async () => {
    const total = await query({ metrics: ["search_clicks"] });
    expect(total.rows.map((r) => r.values.search_clicks)).toEqual(["75"]);
    const byQuery = await query({
      metrics: ["search_clicks", "search_ctr", "sessions"],
      groupBy: "search.query",
    });
    expect(byQuery.rows.map((r) => [r.dimensions?.["search.query"], r.values])).toEqual([
      [
        "boots",
        { search_clicks: "20", search_ctr: "6.666666666666666666666666666666667", sessions: null },
      ],
      ["shoes", { search_clicks: "30", search_ctr: "5", sessions: null }],
    ]);
    expect(byQuery.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "sessions",
      input: "sessions",
      dimension: "search.query",
    });
    const shoes = await query({
      metrics: ["search_impressions"],
      filter: { dimension: "search.query", values: ["shoes"] },
    });
    expect(shoes.rows.map((r) => r.values.search_impressions)).toEqual(["600"]);
  });

  it("splits Search Console's totals by device, and has no device by query", async () => {
    const byDevice = await query({ metrics: ["search_clicks"], groupBy: "search.device" });
    expect(
      byDevice.rows.map((r) => [r.dimensions?.["search.device"], r.values.search_clicks]),
    ).toEqual([
      ["DESKTOP", "50"],
      ["MOBILE", "25"],
    ]);
    const both = await query({
      metrics: ["search_clicks"],
      groupBy: "search.query",
      filter: { dimension: "search.device", values: ["MOBILE"] },
    });
    expect(both.rows).toEqual([]);
    expect(both.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", metric: "search_clicks" }),
    );
  });

  it("refuses a source's breakdown past the row cap, and only that", async () => {
    // Three channels: one period is 3 rows, by day 6.
    const total = await query({ groupBy: "web.channel_group", maxRows: 3 });
    expect(total.rows).toHaveLength(3);
    await expect(
      query({ groupBy: "web.channel_group", granularity: "day", maxRows: 3 }),
    ).rejects.toThrow(/more than 3 rows \(3 groups\)/);
    await expect(
      query({
        metrics: ["search_clicks"],
        groupBy: "search.query",
        granularity: "day",
        maxRows: 1,
      }),
    ).rejects.toThrow(QueryError);
    // A platform breakdown answers as it always has.
    const platforms = await query({ groupBy: "platform", granularity: "day", maxRows: 1 });
    expect(platforms.rows.length).toBeGreaterThan(1);
  });

  it("takes the new keys on the wire, and no other dotted key", async () => {
    const request = {
      brand_id: brand,
      metrics: ["sessions@ga4"],
      from: "2026-03-02",
      to: "2026-03-03",
      granularity: "total",
      group_by: "web.channel_group",
      filter: { dimension: "search.device", values: ["MOBILE"] },
    };
    expect(QueryRequest.safeParse(request).success).toBe(true);
    expect(QueryRequest.safeParse({ ...request, group_by: "web.nowhere" }).success).toBe(false);
    const response = await inA((tx) =>
      runQuery(tx, { ...QueryRequest.parse(request), filter: undefined }, { now }),
    );
    expect(response.rows.map((r) => r.dimensions)).toEqual([
      { "web.channel_group": "Organic Search" },
      { "web.channel_group": "Paid Search" },
      { "web.channel_group": "Unassigned" },
    ]);
  });

  it("keeps each workspace to its own rows", async () => {
    const mine = await query({ groupBy: "web.channel_group" }, B, brandB);
    expect(mine.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values.sessions])).toEqual([
      ["Organic Search", "7"],
    ]);
    const queries = await query({ metrics: ["search_clicks"], groupBy: "search.query" }, B, brandB);
    expect(
      queries.rows.map((r) => [r.dimensions?.["search.query"], r.values.search_clicks]),
    ).toEqual([["shoes", "1"]]);
    const devices = await query(
      {
        metrics: ["search_impressions"],
        filter: { dimension: "search.device", values: ["MOBILE"] },
      },
      B,
      brandB,
    );
    expect(devices.rows.map((r) => r.values.search_impressions)).toEqual(["9"]);
    // RLS itself: workspace B reads none of A's rows from the tables these dimensions read, even
    // naming A's connections.
    await c.tenant.withWorkspace(B, async (tx) => {
      for (const table of [
        webSessionsDaily,
        webKeyEventDaily,
        searchDeviceDaily,
        searchQueryDaily,
      ]) {
        const rows = await tx
          .select({ id: table.connectionId })
          .from(table)
          .where(inArray(table.connectionId, [ga4, gsc]));
        expect(rows).toEqual([]);
      }
    });
    for (const by of [
      { groupBy: "web.channel_group" },
      { groupBy: "search.query" },
      { filter: { dimension: "search.device", values: ["MOBILE"] } },
    ]) {
      await expect(query(by, B, brand)).rejects.toThrow(/not found/);
    }
    const theirs = await query({ groupBy: "web.channel_group" });
    expect(theirs.rows.map((r) => r.values.sessions)).toEqual(["150", "40", "10"]);
  });
});
