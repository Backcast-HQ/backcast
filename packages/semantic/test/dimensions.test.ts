// Grouping and filtering by a custom dimension (ADR 0014) against a real database: rows placed by
// their campaign, rates as ratios of sums within each group, zero versus no data, inputs that
// can't be split, comparisons lined up group for group, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  createField,
  webSessionsDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  campaignTotals,
  queryMetrics,
  QueryError,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const ga4 = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const fact = (
  connectionId: string,
  campaignId: string,
  date: string,
  spend: string,
  impressions: number,
  clicks: number,
) => ({
  workspaceId: A,
  connectionId,
  date,
  campaignId,
  sourceTz: "America/New_York",
  currency: "USD",
  impressions,
  clicks,
  spend,
  runId: run,
});

describe.runIf(adminUrl)("queries by custom dimension", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_dimensions");
    c = connect(db.appUrl, { max: 2 });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [ga4, "ga4"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "c1", name: "BR_Search_Brand" },
        { workspaceId: A, connectionId: google, campaignId: "c2", name: "BR_PMax_Shop" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "BR_Social_Prospecting" },
        // m2 has facts but no campaign row: its name is empty.
      ]);
      await tx
        .insert(adCampaignDaily)
        .values([
          fact(google, "c1", "2026-03-02", "10", 1000, 10),
          fact(google, "c1", "2026-03-03", "20", 1000, 30),
          fact(google, "c2", "2026-03-02", "30", 2000, 20),
          fact(meta, "m1", "2026-03-02", "40", 4000, 40),
          fact(meta, "m2", "2026-03-03", "5", 500, 5),
        ]);
      await tx.execute(
        sql`select ensure_month_partitions('wh.web_sessions_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      // GA4 reported 03-02 only: its sessions split by platform, and no ad platform has sessions.
      await tx.insert(webSessionsDaily).values({
        workspaceId: A,
        connectionId: ga4,
        date: "2026-03-02",
        channelGroup: "Organic Search",
        source: "google",
        medium: "organic",
        sourceTz: "America/New_York",
        currency: "USD",
        sessions: 100,
        engagedSessions: 50,
        screenPageViews: 200,
        keyEvents: "0",
        totalRevenue: "0",
        userEngagementSeconds: 0,
        runId: run,
      });
      await createField(tx, A, brand, {
        key: "media",
        label: "Media",
        rules: [{ when: [], then: { field: "campaign_name", delimiter: "_", part: 2 } }],
        fallback: null,
      });
      await createField(tx, A, brand, {
        key: "channel",
        label: "Channel",
        rules: [
          {
            when: [{ field: "platform", op: "is", value: "google-ads" }],
            then: { value: "Paid search" },
          },
          { when: [{ field: "media", op: "is", value: "social" }], then: { value: "Paid social" } },
        ],
        fallback: null,
      });
      await createField(tx, A, brand, {
        key: "unused",
        label: "Unused",
        rules: [],
        fallback: { value: "x" },
        enabled: false,
      });
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits campaign metrics by group, rates as ratios of sums within each", async () => {
    const result = await query({ metrics: ["spend", "ctr", "sessions"], groupBy: "channel" });
    expect(result.rows).toEqual([
      // 60 clicks over 4000 impressions: 1.5%, not the 2% an average of the days' rates gives.
      row({ channel: "Paid search" }, { spend: "60", ctr: "1.5", sessions: null }),
      row({ channel: "Paid social" }, { spend: "40", ctr: "1", sessions: null }),
      // A field applies to every source (ADR 0043): GA4's sessions carry no campaign, so they
      // fall to the field's fallback, "(not set)" here. Nothing adds across sources.
      row({ channel: null }, { spend: "5", ctr: "1", sessions: "100" }),
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.periods).toEqual([{ from: "2026-03-02", to: "2026-03-03" }]);
  });

  it("answers null for another source by a campaign field with lookup tables off", async () => {
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "off");
    try {
      const result = await query({ metrics: ["spend", "sessions"], groupBy: "channel" });
      expect(result.rows.every((r) => r.values.sessions === null)).toBe(true);
      expect(result.warnings).toContainEqual({
        code: "not_by_dimension",
        metric: "sessions",
        input: "sessions",
        dimension: "channel",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("gives a group 0 on a day its source reported without it, by day", async () => {
    const result = await query({ groupBy: "channel", granularity: "day" });
    const byDay = result.rows.map((r) => [r.from, r.dimensions?.channel, r.values.spend]);
    expect(byDay).toEqual([
      ["2026-03-02", "Paid search", "40"],
      ["2026-03-02", "Paid social", "40"],
      ["2026-03-02", null, "0"],
      ["2026-03-03", "Paid search", "20"],
      ["2026-03-03", "Paid social", "0"],
      ["2026-03-03", null, "5"],
    ]);
  });

  it("filters to some values, the empty one included", async () => {
    const search = await query({
      filter: { dimension: "channel", values: ["Paid search"] },
      granularity: "day",
    });
    expect(search.rows.map((r) => r.values.spend)).toEqual(["40", "20"]);
    expect(search.rows[0]?.dimensions).toBeUndefined();
    const unset = await query({ filter: { dimension: "channel", values: [null] } });
    expect(unset.rows.map((r) => r.values.spend)).toEqual(["5"]);
    const both = await query({
      groupBy: "media",
      filter: { dimension: "channel", values: ["Paid search"] },
    });
    expect(both.rows.map((r) => [r.dimensions?.media, r.values.spend])).toEqual([
      ["PMax", "30"],
      ["Search", "30"],
    ]);
  });

  it("splits by platform and by campaign name, built in for every brand", async () => {
    const byPlatform = await query({ metrics: ["spend", "ctr"], groupBy: "platform" });
    expect(byPlatform.rows).toEqual([
      row({ platform: "google-ads" }, { spend: "60", ctr: "1.5" }),
      row({ platform: "meta-ads" }, { spend: "45", ctr: "1" }),
    ]);
    expect(byPlatform.warnings.filter((w) => w.code === "not_by_dimension")).toEqual([]);
    const byCampaign = await query({ metrics: ["spend", "sessions"], groupBy: "campaign_name" });
    expect(byCampaign.rows.map((r) => [r.dimensions?.campaign_name, r.values.spend])).toEqual([
      ["BR_PMax_Shop", "30"],
      ["BR_Search_Brand", "30"],
      ["BR_Social_Prospecting", "40"],
      [null, "5"],
    ]);
    expect(byCampaign.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "sessions",
      input: "sessions",
      dimension: "campaign_name",
    });
  });

  it("gives a platform no data, not 0, for what only other platforms report", async () => {
    const result = await query({ metrics: ["spend", "sessions"], groupBy: "platform" });
    expect(result.rows).toEqual([
      row({ platform: "ga4" }, { spend: null, sessions: "100" }),
      row({ platform: "google-ads" }, { spend: "60", sessions: null }),
      row({ platform: "meta-ads" }, { spend: "45", sessions: null }),
    ]);
    const byDay = await query({ metrics: ["sessions"], groupBy: "platform", granularity: "day" });
    expect(byDay.rows.map((r) => [r.from, r.dimensions?.platform, r.values.sessions])).toEqual([
      ["2026-03-02", "ga4", "100"],
      ["2026-03-03", "ga4", null], // GA4 didn't report 03-03: no data, not 0
    ]);
    const meta = await query({
      metrics: ["spend", "sessions"],
      filter: [{ dimension: "platform", values: ["meta-ads"] }],
    });
    expect(meta.rows.map((r) => r.values)).toEqual([{ spend: "45", sessions: null }]);
  });

  it("filters by a list, every filter applying", async () => {
    const both = await query({
      groupBy: "campaign_name",
      filter: [
        { dimension: "platform", values: ["google-ads"] },
        { dimension: "media", values: ["Search", "Social"] },
      ],
    });
    expect(both.rows.map((r) => [r.dimensions?.campaign_name, r.values.spend])).toEqual([
      ["BR_Search_Brand", "30"],
    ]);
    const meta = await query({ filter: [{ dimension: "platform", values: ["meta-ads"] }] });
    expect(meta.rows.map((r) => r.values.spend)).toEqual(["45"]);
    await expect(
      query({
        filter: [
          { dimension: "platform", values: ["meta-ads"] },
          { dimension: "platform", values: ["google-ads"] },
        ],
      }),
    ).rejects.toThrow(/each dimension once/);
  });

  it("refuses a dimension the brand doesn't have or has turned off", async () => {
    for (const key of ["nowhere", "unused"]) {
      await expect(query({ groupBy: key })).rejects.toThrow(QueryError);
      await expect(query({ filter: { dimension: key, values: ["x"] } })).rejects.toThrow(
        /not one of the brand's custom dimensions/,
      );
    }
  });

  it("lines comparison rows up group for group", async () => {
    const response = await inA((tx) =>
      runQuery(
        tx,
        {
          brand_id: brand,
          metrics: ["spend@google-ads", "spend@meta-ads"],
          from: "2026-03-03",
          to: "2026-03-03",
          granularity: "total",
          group_by: "channel",
          compare: "previous_period",
        },
        { now },
      ),
    );
    // Each source on its own (ADR 0042), never added: a group a source reported nothing in on a
    // day it reported is 0, as in a query of its own.
    const groups = (rows: typeof response.rows) =>
      rows.map((r) => [
        r.dimensions?.channel,
        r.values["spend@google-ads"],
        r.values["spend@meta-ads"],
      ]);
    expect(groups(response.rows)).toEqual([
      ["Paid search", "20", "0"],
      ["Paid social", "0", "0"],
      [null, "0", "5"],
    ]);
    expect(groups(response.compare_rows ?? [])).toEqual([
      ["Paid search", "40", "0"],
      ["Paid social", "0", "40"],
      [null, "0", "0"],
    ]);
  });

  it("totals each campaign for the preview, with what its rules read", async () => {
    const totals = await inA((tx) => campaignTotals(tx, brand, "2026-03-02", "2026-03-03"));
    expect(totals.currency).toBe("USD");
    expect(totals.campaigns).toEqual([
      {
        campaign: {
          campaign_name: "BR_Social_Prospecting",
          campaign_type: null,
          platform: "meta-ads",
          account_name: "meta-ads account",
        },
        spend: "40",
        clicks: "40",
      },
      expect.objectContaining({ spend: "30", clicks: "20" }),
      expect.objectContaining({ spend: "30", clicks: "40" }),
      {
        campaign: {
          campaign_name: null,
          campaign_type: null,
          platform: "meta-ads",
          account_name: "meta-ads account",
        },
        spend: "5",
        clicks: "5",
      },
    ]);
  });

  it("keeps another workspace out", async () => {
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        queryMetrics(tx, {
          brandId: brand,
          metrics: ["spend"],
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          groupBy: "channel",
        }),
      ),
    ).rejects.toThrow(/not found/);
    for (const by of [
      { groupBy: "platform" },
      { groupBy: "campaign_name" },
      { filter: [{ dimension: "platform", values: ["meta-ads"] }] },
    ]) {
      await expect(
        c.tenant.withWorkspace(B, (tx) =>
          queryMetrics(tx, {
            brandId: brand,
            metrics: ["spend"],
            from: "2026-03-02",
            to: "2026-03-03",
            granularity: "total",
            ...by,
          }),
        ),
      ).rejects.toThrow(/not found/);
    }
    await expect(
      c.tenant.withWorkspace(B, (tx) => campaignTotals(tx, brand, "2026-03-02", "2026-03-03")),
    ).rejects.toThrow(/not found/);
  });
});

function row(dimensions: Record<string, string | null>, values: Record<string, string | null>) {
  return { from: "2026-03-02", to: "2026-03-03", dimensions, values };
}
