// The Semrush mappings (ADR 0022, as ADR 0036 changes them): every row is provider 'semrush'; the
// monthly streams land the own domain and the brand's competitors apart by role, dated the 1st,
// with Ahrefs' columns and the position buckets null; Position Tracking lands each checked day,
// position null outside the top 100, and the keyword's tags and volume in wh.rank_keywords; a
// restated window replaces what it held. Domains are example ones.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  rankKeywordDaily,
  rankKeywords,
  seoBacklinksMonthly,
  seoDomainMonthly,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const CAMPAIGN = "1000001_20001";

const domainMonth = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-01",
  domain: "example.com",
  market: "us",
  role: "own",
  organicKeywords: 1250,
  organicTraffic: 5400,
  organicTrafficCost: "2310.5",
  paidKeywords: 12,
  paidTraffic: 80,
  paidTrafficCost: "95",
  ...over,
});
const backlinksMonth = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-01",
  domain: "example.com",
  role: "own",
  backlinks: 9100,
  referringDomains: 410,
  authorityScore: 38,
  ...over,
});
const keywordDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  trackingId: CAMPAIGN,
  keyword: "wool socks",
  tags: ["socks"],
  searchVolume: 2400,
  position: 4,
  visibility: "12.5",
  estimatedTraffic: "31.2",
  landingUrl: "https://example.com/socks",
  ...over,
});

describe("Semrush mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands a domain's month as semrush's, in USD, with the buckets Semrush doesn't give null", () => {
    const [row] = mappings.semrushDomainMonthly.map(
      mappings.semrushDomainMonth.parse(domainMonth()),
      ctx,
    );
    expect(row).toMatchObject({
      provider: "semrush",
      date: "2026-01-01",
      domain: "example.com",
      market: "us",
      role: "own",
      organicKeywords: 1250,
      organicTrafficCost: "2310.5",
      currency: "USD",
      organicKeywords1To3: null,
      organicKeywords51To100: null,
    });
  });

  it("lands the backlink profile with the Authority Score, and no Domain Rating", () => {
    const [row] = mappings.semrushBacklinksMonthly.map(
      mappings.semrushBacklinksMonth.parse(backlinksMonth()),
      ctx,
    );
    expect(row).toMatchObject({
      provider: "semrush",
      backlinks: 9100,
      referringDomains: 410,
      authorityScore: 38,
      domainRating: null,
    });
  });

  it("lands a keyword's day in the campaign's one location, and its names in the dimension", () => {
    const parsed = mappings.semrushKeywordDay.parse(keywordDay({ position: null }));
    const [row] = mappings.semrushPositionTracking.map(parsed, ctx);
    expect(row).toMatchObject({ provider: "semrush", location: "", position: null });
    expect(mappings.semrushPositionTracking.dimension?.map(parsed, ctx)).toEqual([
      expect.objectContaining({ location: "", tags: ["socks"], searchVolume: 2400 }),
    ]);
  });

  it("refuses rows that drifted from the stream's shape", () => {
    for (const bad of [
      domainMonth({ date: "2026-01-15" }),
      domainMonth({ domain: "Example.com" }),
      domainMonth({ role: "partner" }),
      domainMonth({ organicTrafficCost: "-1" }),
    ]) {
      expect(mappings.semrushDomainMonth.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(
      mappings.semrushBacklinksMonth.safeParse(backlinksMonth({ authorityScore: 101 })).success,
    ).toBe(false);
    for (const bad of [
      keywordDay({ position: 0 }),
      keywordDay({ position: 101 }),
      keywordDay({ trackingId: "x" }),
    ]) {
      expect(mappings.semrushKeywordDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("Semrush mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    stream: string,
    key: string[],
    rows: object[],
    w: { from: string; to: string },
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("semrush", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "UTC",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_semrush_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "semrush",
        externalAccountId: "example.com",
        name: "example.com",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the own domain and a competitor by role, and a restated window replaces them", async () => {
    const window = { from: "2025-12-01", to: "2026-01-31" };
    expect(
      await landAndLoad(
        "domain_monthly",
        ["domain", "market"],
        [
          domainMonth({ date: "2025-12-01", organicKeywords: 1200 }),
          domainMonth(),
          domainMonth({ domain: "rival.example", role: "competitor", organicKeywords: 900 }),
        ],
        window,
      ),
    ).toBe(3);
    await landAndLoad(
      "domain_monthly",
      ["domain", "market"],
      [domainMonth({ organicKeywords: 1300 })],
      {
        from: "2026-01-01",
        to: "2026-01-31",
      },
    );
    const rows = await select((tx) =>
      tx
        .select({
          date: seoDomainMonthly.date,
          domain: seoDomainMonthly.domain,
          role: seoDomainMonthly.role,
          keywords: seoDomainMonthly.organicKeywords,
        })
        .from(seoDomainMonthly)
        .orderBy(asc(seoDomainMonthly.date), asc(seoDomainMonthly.domain)),
    );
    expect(rows).toEqual([
      { date: "2025-12-01", domain: "example.com", role: "own", keywords: 1200 },
      { date: "2026-01-01", domain: "example.com", role: "own", keywords: 1300 },
    ]);
  });

  it("loads backlink months", async () => {
    await landAndLoad(
      "backlinks_monthly",
      ["domain"],
      [
        backlinksMonth(),
        backlinksMonth({ domain: "rival.example", role: "competitor", authorityScore: null }),
      ],
      { from: "2026-01-01", to: "2026-01-31" },
    );
    const rows = await select((tx) =>
      tx
        .select({ domain: seoBacklinksMonthly.domain, score: seoBacklinksMonthly.authorityScore })
        .from(seoBacklinksMonthly)
        .orderBy(asc(seoBacklinksMonthly.domain)),
    );
    expect(rows).toEqual([
      { domain: "example.com", score: 38 },
      { domain: "rival.example", score: null },
    ]);
  });

  it("loads checked days and the keywords' tags and volume", async () => {
    await landAndLoad(
      "position_tracking",
      ["trackingId", "keyword"],
      [
        keywordDay(),
        keywordDay({
          date: "2026-01-11",
          position: null,
          landingUrl: null,
          tags: ["socks", "winter"],
        }),
      ],
      { from: "2026-01-01", to: "2026-01-31" },
    );
    const days = await select((tx) =>
      tx
        .select({ date: rankKeywordDaily.date, position: rankKeywordDaily.position })
        .from(rankKeywordDaily)
        .orderBy(asc(rankKeywordDaily.date)),
    );
    expect(days).toEqual([
      { date: "2026-01-10", position: 4 },
      { date: "2026-01-11", position: null },
    ]);
    const names = await select((tx) =>
      tx.select({ tags: rankKeywords.tags, volume: rankKeywords.searchVolume }).from(rankKeywords),
    );
    expect(names).toEqual([{ tags: ["socks", "winter"], volume: 2400 }]);
  });
});
