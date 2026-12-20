// SEO rank and domain facts (migration 0110, ADR 0022 and 0036): tenant isolation on all four
// tables, one row per key, months dated on their 1st, a provider and role from fixed lists, null
// (never 0) where a provider doesn't report a figure, restatement by delete and insert only, the
// keyword dimension's upsert, and the cascade when a connection goes. Domains are example ones.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  rankKeywordDaily,
  rankKeywords,
  seoBacklinksMonthly,
  seoDomainMonthly,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conns = { [A]: randomUUID(), [B]: randomUUID() };
const brandOf = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const domainRow = (ws: string, over: Partial<typeof seoDomainMonthly.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-01",
  provider: "semrush" as const,
  domain: "example.com",
  market: "us",
  role: "own" as const,
  organicKeywords: 1200,
  organicTraffic: 5400,
  organicTrafficCost: "2310.000000",
  paidKeywords: 12,
  paidTraffic: 80,
  paidTrafficCost: "95.500000",
  sourceTz: "UTC",
  runId: run,
  ...over,
});
const backlinkRow = (ws: string, over: Partial<typeof seoBacklinksMonthly.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-01",
  provider: "semrush" as const,
  domain: "example.com",
  role: "own" as const,
  backlinks: 9100,
  referringDomains: 410,
  authorityScore: 38,
  sourceTz: "UTC",
  runId: run,
  ...over,
});
const rankRow = (ws: string, over: Partial<typeof rankKeywordDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  provider: "semrush" as const,
  trackingId: "1000001_20001",
  keyword: "wool socks",
  position: 4,
  visibility: "12.5",
  estimatedTraffic: "31.2",
  landingUrl: "https://example.com/socks",
  sourceTz: "UTC",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh SEO rank and domain", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_seo");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandOf[ws] ?? "",
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conns[ws] ?? "",
          brandId: brandOf[ws] ?? "",
          provider: "semrush",
          externalAccountId: `${slug}.example.com`,
          name: slug,
        });
        for (const t of [
          "wh.rank_keyword_daily",
          "wh.seo_domain_monthly",
          "wh.seo_backlinks_monthly",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-01-01', '2026-06-30')`,
          );
        }
        await tx.insert(seoDomainMonthly).values(domainRow(ws));
        await tx.insert(seoBacklinksMonthly).values(backlinkRow(ws));
        await tx.insert(rankKeywordDaily).values(rankRow(ws));
        await tx.insert(rankKeywords).values({
          workspaceId: ws,
          connectionId: conns[ws] ?? "",
          trackingId: "1000001_20001",
          keyword: "wool socks",
          tags: ["socks"],
          searchVolume: 2400,
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows in every table, and nothing with no workspace set", async () => {
    for (const table of [rankKeywords, rankKeywordDaily, seoDomainMonthly, seoBacklinksMonthly]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    for (const t of [
      "wh.rank_keywords",
      "wh.rank_keyword_daily",
      "wh.seo_domain_monthly",
      "wh.seo_backlinks_monthly",
    ]) {
      expect((await raw.query(`select * from ${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace or onto its connection", async () => {
    expect(
      (await asA((tx) => tx.insert(seoDomainMonthly).values(domainRow(B, { market: "uk" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(seoDomainMonthly)
            .values(domainRow(A, { connectionId: conns[B] ?? "", market: "uk" })),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (await asA((tx) => tx.insert(rankKeywordDaily).values(rankRow(B, { date: "2026-02-11" }))))
        ?.code,
    ).toBe("42501");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(seoBacklinksMonthly)
        .where(eq(seoBacklinksMonthly.connectionId, conns[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
  });

  it("keeps one row per key: a domain and market a month, a keyword a day", async () => {
    expect((await asA((tx) => tx.insert(seoDomainMonthly).values(domainRow(A))))?.code).toBe(
      "23505",
    );
    expect((await asA((tx) => tx.insert(seoBacklinksMonthly).values(backlinkRow(A))))?.code).toBe(
      "23505",
    );
    expect((await asA((tx) => tx.insert(rankKeywordDaily).values(rankRow(A))))?.code).toBe("23505");
    // Another market, a competitor's domain, or another location is its own row.
    expect(
      await asA((tx) =>
        tx
          .insert(seoDomainMonthly)
          .values([
            domainRow(A, { market: "uk" }),
            domainRow(A, { domain: "competitor.example", role: "competitor" }),
          ]),
      ),
    ).toBeUndefined();
    expect(
      await asA((tx) => tx.insert(rankKeywordDaily).values(rankRow(A, { location: "us:Denver" }))),
    ).toBeUndefined();
  });

  it("keeps a figure a provider doesn't report null, never 0", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(rankKeywordDaily).values(
        rankRow(A, {
          keyword: "unranked phrase",
          position: null,
          visibility: "0",
          estimatedTraffic: "0",
          landingUrl: null,
        }),
      ),
    );
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          position: rankKeywordDaily.position,
          bucket: seoDomainMonthly.organicKeywords1To3,
          rating: seoBacklinksMonthly.domainRating,
        })
        .from(rankKeywordDaily)
        .innerJoin(seoDomainMonthly, eq(seoDomainMonthly.workspaceId, rankKeywordDaily.workspaceId))
        .innerJoin(
          seoBacklinksMonthly,
          eq(seoBacklinksMonthly.workspaceId, rankKeywordDaily.workspaceId),
        )
        .where(eq(rankKeywordDaily.keyword, "unranked phrase"))
        .limit(1),
    );
    expect(row).toEqual({ position: null, bucket: null, rating: null });
  });

  it("refuses rows the ADRs don't allow", async () => {
    const badDomain: Partial<typeof seoDomainMonthly.$inferInsert>[] = [
      // A month not dated on its 1st.
      { date: "2026-03-15" },
      { provider: "moz" as "semrush", date: "2026-03-01" },
      { role: "partner" as "own", date: "2026-03-01" },
      // Hosts are stored lowercase.
      { domain: "Example.com", date: "2026-03-01" },
      { market: "US", date: "2026-03-01" },
      { organicKeywords: -1, date: "2026-03-01" },
      { sourceTz: "Mars/Olympus", date: "2026-03-01" },
    ];
    for (const over of badDomain) {
      expect(
        (await asA((tx) => tx.insert(seoDomainMonthly).values(domainRow(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    const badBacklinks: Partial<typeof seoBacklinksMonthly.$inferInsert>[] = [
      { authorityScore: 101, date: "2026-03-01" },
      // Each provider's score is its own: Semrush has no Domain Rating, Ahrefs no Authority Score.
      { domainRating: "40.00", date: "2026-03-01" },
      { provider: "ahrefs", date: "2026-03-01" },
    ];
    for (const over of badBacklinks) {
      expect(
        (await asA((tx) => tx.insert(seoBacklinksMonthly).values(backlinkRow(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    for (const over of [{ position: 0 }, { position: 101 }, { keyword: "" }]) {
      expect(
        (
          await asA((tx) =>
            tx.insert(rankKeywordDaily).values(rankRow(A, { date: "2026-03-02", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const t of ["rank_keyword_daily", "seo_domain_monthly", "seo_backlinks_monthly"]) {
      expect(
        (await asA((tx) => tx.execute(sql.raw(`update wh.${t} set run_id = run_id`))))?.code,
        t,
      ).toBe("42501");
    }
  });

  it("upserts a keyword's tags and search volume", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(rankKeywords)
        .values({
          workspaceId: A,
          connectionId: conns[A] ?? "",
          trackingId: "1000001_20001",
          keyword: "wool socks",
          tags: ["socks", "winter"],
          searchVolume: 2900,
        })
        .onConflictDoUpdate({
          target: [
            rankKeywords.workspaceId,
            rankKeywords.connectionId,
            rankKeywords.trackingId,
            rankKeywords.location,
            rankKeywords.keyword,
          ],
          set: { tags: ["socks", "winter"], searchVolume: 2900 },
        }),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ tags: rankKeywords.tags, volume: rankKeywords.searchVolume }).from(rankKeywords),
    );
    expect(rows).toEqual([{ tags: ["socks", "winter"], volume: 2900 }]);
  });

  it("keeps at most 10 competitors on a brand", async () => {
    const domains = Array.from({ length: 11 }, (_, i) => `rival${i}.example`);
    expect(
      (
        await asA((tx) =>
          tx
            .update(brands)
            .set({ seoCompetitors: domains })
            .where(eq(brands.id, brandOf[A] ?? "")),
        )
      )?.code,
    ).toBe("23514");
    expect(
      await asA((tx) =>
        tx
          .update(brands)
          .set({ seoCompetitors: domains.slice(0, 10) })
          .where(eq(brands.id, brandOf[A] ?? "")),
      ),
    ).toBeUndefined();
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, conns[B] ?? "")),
    );
    for (const table of [rankKeywords, rankKeywordDaily, seoDomainMonthly, seoBacklinksMonthly]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
    expect(
      await conn.tenant.withWorkspace(A, (tx) => tx.select().from(seoDomainMonthly)),
    ).toHaveLength(3);
  });
});
