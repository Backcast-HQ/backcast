// Semrush's SEO metrics (ADR 0022, as ADR 0036 changes it) through the semantic layer: a domain's
// monthly levels answer only a whole calendar month of one stored row, never summed across months,
// domains or markets, and never 0 for a month without a row; the brand's own domain feeds them and
// competitors only by `seo.domain`; amounts convert to the brand's currency; rank tracking's levels
// are each campaign's latest checked day, and average rank and visibility are ratios of sums;
// complete periods only; and tenant isolation. Domains are example ones.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  rankKeywordDaily,
  seoBacklinksMonthly,
  seoDomainMonthly,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { metricSources, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();
const CAMPAIGN = "1000001_20001";

const month = (
  workspaceId: string,
  connectionId: string,
  date: string,
  over: Partial<typeof seoDomainMonthly.$inferInsert> = {},
): typeof seoDomainMonthly.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  provider: "semrush",
  domain: "example.com",
  market: "us",
  role: "own",
  organicKeywords: 1200,
  organicTraffic: 5000,
  organicTrafficCost: "2000",
  paidKeywords: 10,
  paidTraffic: 80,
  paidTrafficCost: "95",
  sourceTz: "UTC",
  runId: run,
  ...over,
});
const links = (
  workspaceId: string,
  connectionId: string,
  date: string,
  over: Partial<typeof seoBacklinksMonthly.$inferInsert> = {},
): typeof seoBacklinksMonthly.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  provider: "semrush",
  domain: "example.com",
  role: "own",
  backlinks: 9000,
  referringDomains: 400,
  authorityScore: 38,
  sourceTz: "UTC",
  runId: run,
  ...over,
});
const rank = (
  date: string,
  keyword: string,
  position: number | null,
  over: Partial<typeof rankKeywordDaily.$inferInsert> = {},
): typeof rankKeywordDaily.$inferInsert => ({
  workspaceId: A,
  connectionId: connA,
  date,
  provider: "semrush",
  trackingId: CAMPAIGN,
  keyword,
  position,
  visibility: position === null ? "0" : String(30 / position),
  estimatedTraffic: position === null ? "0" : "10",
  landingUrl: null,
  sourceTz: "UTC",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("Semrush SEO metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (
    workspaceId: string,
    brandId: string,
    q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>,
  ) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        from: "2026-10-01",
        to: "2026-10-31",
        granularity: "month",
        now: new Date("2026-12-20T12:00:00Z"),
        ...q,
      }),
    );
  const values = async (q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>) =>
    (await query(A, brandA, q)).rows.map((r) => ({ from: r.from, to: r.to, ...r.values }));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_seo");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      // The brand reports in euros: a month's USD value converts at its first day's rate.
      await admin.query(
        `insert into wh.fx_rates values ('2026-10-01', 'USD', 'EUR', 0.9, 'ecb'), ('2026-11-01', 'USD', 'EUR', 0.8, 'ecb')`,
      );
    } finally {
      await admin.end();
    }
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, connA],
      [B, "bravo", brandB, connB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "EUR",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "semrush",
          externalAccountId: `${slug}.example`,
          name: slug,
        });
        for (const t of [
          "wh.seo_domain_monthly",
          "wh.seo_backlinks_monthly",
          "wh.rank_keyword_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-08-01', '2026-12-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(seoDomainMonthly).values([
        month(A, connA, "2026-10-01"),
        month(A, connA, "2026-11-01", { organicKeywords: 1300, organicTrafficCost: "2500" }),
        // September: Semrush gave no keyword count, so that figure has no data.
        month(A, connA, "2026-09-01", { organicKeywords: null }),
        // A competitor saved on the brand, the same months: never in the brand's own figures.
        month(A, connA, "2026-10-01", {
          domain: "rival.example",
          role: "competitor",
          organicKeywords: 4000,
        }),
        month(A, connA, "2026-11-01", {
          domain: "rival.example",
          role: "competitor",
          organicKeywords: 4100,
        }),
      ]);
      await tx.insert(seoBacklinksMonthly).values([
        links(A, connA, "2026-10-01"),
        links(A, connA, "2026-11-01", { authorityScore: 40 }),
        links(A, connA, "2026-10-01", {
          domain: "rival.example",
          role: "competitor",
          authorityScore: 55,
        }),
      ]);
      await tx.insert(rankKeywordDaily).values([
        // The campaign checked on the 10th and the 12th; the 11th was never checked.
        rank("2026-10-10", "wool socks", 4),
        rank("2026-10-10", "merino socks", 12),
        rank("2026-10-10", "gift socks", null),
        rank("2026-10-12", "wool socks", 2),
        rank("2026-10-12", "merino socks", null),
        rank("2026-10-12", "gift socks", null),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(seoDomainMonthly)
        .values(month(B, connB, "2026-10-01", { organicKeywords: 99999 }));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers a whole month with the brand's own domain's figure, its value converted", async () => {
    expect(
      await values({
        metrics: [
          "organic_keywords@semrush",
          "organic_traffic_est@semrush",
          "organic_traffic_value@semrush",
          "backlinks@semrush",
          "referring_domains@semrush",
          "authority_score@semrush",
        ],
        from: "2026-10-01",
        to: "2026-11-30",
      }),
    ).toEqual([
      {
        from: "2026-10-01",
        to: "2026-10-31",
        "organic_keywords@semrush": "1200",
        "organic_traffic_est@semrush": "5000",
        "organic_traffic_value@semrush": "1800",
        "backlinks@semrush": "9000",
        "referring_domains@semrush": "400",
        "authority_score@semrush": "38",
      },
      {
        from: "2026-11-01",
        to: "2026-11-30",
        "organic_keywords@semrush": "1300",
        "organic_traffic_est@semrush": "5000",
        "organic_traffic_value@semrush": "2000",
        "backlinks@semrush": "9000",
        "referring_domains@semrush": "400",
        "authority_score@semrush": "40",
      },
    ]);
  });

  it("never sums months: a two-month total or a week has no value, with not_by_period", async () => {
    const total = await query(A, brandA, {
      metrics: ["organic_keywords@semrush"],
      from: "2026-10-01",
      to: "2026-11-30",
      granularity: "total",
    });
    expect(total.rows[0]?.values["organic_keywords@semrush"]).toBeNull();
    expect(total.warnings).toContainEqual({
      code: "not_by_period",
      metric: "organic_keywords@semrush",
      input: "organic_keywords",
    });
    const weeks = await query(A, brandA, {
      metrics: ["backlinks@semrush"],
      // Weeks around October's row: neither is the month.
      from: "2026-09-28",
      to: "2026-10-11",
      granularity: "week",
    });
    expect(weeks.rows.every((r) => r.values["backlinks@semrush"] === null)).toBe(true);
    expect(weeks.warnings.map((w) => w.code)).toContain("not_by_period");
  });

  it("answers a month without the figure as no data, never 0", async () => {
    expect(
      await values({
        metrics: ["organic_keywords@semrush", "organic_traffic_est@semrush"],
        from: "2026-08-01",
        to: "2026-09-30",
      }),
    ).toEqual([
      {
        from: "2026-08-01",
        to: "2026-08-31",
        "organic_keywords@semrush": null,
        "organic_traffic_est@semrush": null,
      },
      {
        from: "2026-09-01",
        to: "2026-09-30",
        "organic_keywords@semrush": null,
        "organic_traffic_est@semrush": "5000",
      },
    ]);
  });

  it("reports complete periods only: the month in progress has no value", async () => {
    const result = await query(A, brandA, {
      metrics: ["organic_keywords@semrush"],
      from: "2026-12-01",
      to: "2026-12-31",
    });
    // Rows stop at yesterday: December 1 to 19 isn't a whole month.
    expect(result.rows.map((r) => [r.from, r.to, r.values["organic_keywords@semrush"]])).toEqual([
      ["2026-12-01", "2026-12-19", null],
    ]);
  });

  it("shows each competitor beside the brand's domain by seo.domain, each its own row", async () => {
    const result = await query(A, brandA, {
      metrics: ["organic_keywords@semrush", "authority_score@semrush"],
      groupBy: "seo.domain",
    });
    expect(
      Object.fromEntries(result.rows.map((r) => [r.dimensions?.["seo.domain"], r.values])),
    ).toEqual({
      "example.com": { "organic_keywords@semrush": "1200", "authority_score@semrush": "38" },
      "rival.example": { "organic_keywords@semrush": "4000", "authority_score@semrush": "55" },
    });
  });

  it("never adds two domains: a filter keeping both leaves no value", async () => {
    const result = await query(A, brandA, {
      metrics: ["organic_keywords@semrush"],
      filter: { dimension: "seo.domain", values: ["example.com", "rival.example"] },
    });
    expect(result.rows[0]?.values["organic_keywords@semrush"]).toBeNull();
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", dimension: "seo.domain" }),
    );
  });

  it("never adds two markets of one domain", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(seoDomainMonthly).values(month(A, connA, "2026-11-01", { market: "uk" })),
    );
    const result = await query(A, brandA, {
      metrics: ["organic_keywords@semrush"],
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(result.rows[0]?.values["organic_keywords@semrush"]).toBeNull();
    expect(result.warnings).toContainEqual({
      code: "not_by_period",
      metric: "organic_keywords@semrush",
      input: "organic_keywords",
    });
    const byMarket = await query(A, brandA, {
      metrics: ["organic_keywords@semrush"],
      from: "2026-11-01",
      to: "2026-11-30",
      groupBy: "seo.market",
    });
    expect(
      Object.fromEntries(
        byMarket.rows.map((r) => [
          r.dimensions?.["seo.market"],
          r.values["organic_keywords@semrush"],
        ]),
      ),
    ).toEqual({ uk: "1200", us: "1300" });
  });

  it("takes rank levels on the campaign's latest checked day, and ratios over keyword-days", async () => {
    const [row] = await values({
      metrics: [
        "keywords_tracked@semrush",
        "keywords_ranked@semrush",
        "keywords_top_3@semrush",
        "keywords_top_10@semrush",
        "average_rank@semrush",
        "rank_visibility@semrush",
        "rank_est_traffic@semrush",
      ],
      granularity: "total",
    });
    expect(row).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
      // The 12th: three tracked, one ranked, at 2.
      "keywords_tracked@semrush": "3",
      "keywords_ranked@semrush": "1",
      "keywords_top_3@semrush": "1",
      "keywords_top_10@semrush": "1",
      // (4 + 12 + 2) / 3 ranked keyword-days; unranked days count toward neither part.
      "average_rank@semrush": "6",
      // (7.5 + 2.5 + 0 + 15 + 0 + 0) / 6 keyword-days with a visibility.
      "rank_visibility@semrush": "4.166666666666666666666666666666667",
      "rank_est_traffic@semrush": "30",
    });
  });

  it("splits rankings by keyword, and has no rankings on a day never checked", async () => {
    const byKeyword = await query(A, brandA, {
      metrics: ["average_rank@semrush", "keywords_ranked@semrush"],
      groupBy: "rank.keyword",
    });
    expect(
      Object.fromEntries(byKeyword.rows.map((r) => [r.dimensions?.["rank.keyword"], r.values])),
    ).toEqual({
      "gift socks": { "average_rank@semrush": null, "keywords_ranked@semrush": "0" },
      "merino socks": { "average_rank@semrush": "12", "keywords_ranked@semrush": "0" },
      "wool socks": { "average_rank@semrush": "3", "keywords_ranked@semrush": "1" },
    });
    const day = await values({
      metrics: ["keywords_tracked@semrush"],
      from: "2026-10-11",
      to: "2026-10-11",
      granularity: "day",
    });
    expect(day).toEqual([
      { from: "2026-10-11", to: "2026-10-11", "keywords_tracked@semrush": null },
    ]);
  });

  it("reads SEO figures from Semrush alone, and never answers buckets no provider reads", async () => {
    expect(metricSources("organic_keywords")).toEqual(["semrush"]);
    expect(metricSources("average_rank")).toEqual(["semrush"]);
    expect(metricSources("organic_keywords_top_10")).toEqual([]);
  });

  it("reads only the workspace's own figures", async () => {
    expect(
      (await query(B, brandB, { metrics: ["organic_keywords@semrush"] })).rows[0]?.values,
    ).toEqual({ "organic_keywords@semrush": "99999" });
    await expect(query(B, brandA, { metrics: ["organic_keywords@semrush"] })).rejects.toThrow();
  });
});
