// Ad platform detail (migration 0065, ADR 0035): ad groups, ads and keywords, the re-cuts below
// the campaign, conversion actions by ad and device, and search impression share. Tenant isolation
// on every new table, one row per key with a missing ad group counted once, and the checks that
// keep the stored values to what the ADR allows.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adDeviceDaily,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  adSearchShareDaily,
  adSearchTermDaily,
  brands,
  connect,
  connections,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ads1 = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();
const DAY = "2026-02-02";

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const key = (ws: string) => ({
  workspaceId: ws,
  connectionId: ads1[ws] ?? "",
  date: DAY,
  campaignId: "c1",
});
const money = (ws: string) => ({
  ...key(ws),
  sourceTz: "America/Chicago",
  currency: "USD",
  impressions: 1000,
  clicks: 40,
  spend: "52.10",
  runId: run,
});
const action = (ws: string) => ({
  ...key(ws),
  actionId: "omni_purchase",
  actionCategory: "PURCHASE",
  sourceTz: "America/Chicago",
  currency: "USD",
  conversions: "2",
  conversionsValue: "80.00",
  runId: run,
});

/** One row of every new table for a workspace. */
async function seed(conn: Connection, ws: string) {
  const c = ads1[ws] ?? "";
  await conn.tenant.withWorkspace(ws, async (tx) => {
    await tx.insert(adGroups).values({
      workspaceId: ws,
      connectionId: c,
      adGroupId: "g1",
      campaignId: "c1",
      name: "Prospecting",
      adGroupType: "SEARCH_STANDARD",
    });
    await tx.insert(ads).values({
      workspaceId: ws,
      connectionId: c,
      adId: "a1",
      campaignId: "c1",
      adGroupId: "g1",
      name: "Spring sale",
      adType: "RESPONSIVE_SEARCH_AD",
      finalUrl: "https://example.com/spring",
    });
    await tx.insert(adKeywords).values({
      workspaceId: ws,
      connectionId: c,
      adGroupId: "g1",
      criterionId: "k1",
      campaignId: "c1",
      text: "running shoes",
      matchType: "PHRASE",
    });
    await tx.insert(adGroupDaily).values({ ...money(ws), adGroupId: "g1", videoP25: "12.5" });
    await tx.insert(adDaily).values({ ...money(ws), adGroupId: "g1", adId: "a1" });
    await tx.insert(adDeviceDaily).values({ ...money(ws), device: "MOBILE" });
    await tx.insert(adKeywordDaily).values({ ...money(ws), adGroupId: "g1", criterionId: "k1" });
    await tx
      .insert(adSearchTermDaily)
      .values({ ...money(ws), adGroupId: "g1", searchTerm: "red shoes", matchType: "NEAR_EXACT" });
    await tx.insert(adDetailActionDaily).values({ ...action(ws), adGroupId: "g1", adId: "a1" });
    await tx.insert(adDeviceActionDaily).values({ ...action(ws), device: "DESKTOP" });
    await tx.insert(adSearchShareDaily).values({
      ...key(ws),
      sourceTz: "America/Chicago",
      impressions: 600,
      eligibleImpressions: "1000",
      lostBudgetImpressions: "250",
      lostRankImpressions: "150",
      capped: false,
      runId: run,
    });
  });
}

const FACTS = [
  "wh.ad_group_daily",
  "wh.ad_daily",
  "wh.ad_device_daily",
  "wh.ad_keyword_daily",
  "wh.ad_search_term_daily",
  "wh.ad_detail_action_daily",
  "wh.ad_device_action_daily",
  "wh.ad_search_share_daily",
];

describe.runIf(adminUrl)("wh ad detail", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ad_detail");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: ads1[ws] ?? "",
          brandId: brand,
          provider: "google-ads",
          externalAccountId: `${slug}-ads`,
          name: slug,
        });
      });
      for (const table of FACTS) {
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-02-01', '2026-02-28')`,
          ),
        );
      }
      await seed(conn, ws);
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of ["wh.ad_groups", "wh.ads", "wh.ad_keywords", ...FACTS]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(sql`select distinct workspace_id from ${sql.raw(table)}`),
      );
      expect(rows.rows, table).toEqual([{ workspace_id: A }]);
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect((await asA((tx) => tx.insert(adDaily).values({ ...money(B), adId: "a2" })))?.code).toBe(
      "42501",
    );
    expect(
      (
        await asA((tx) =>
          tx.insert(adDaily).values({ ...money(A), connectionId: ads1[B] ?? "", adId: "a2" }),
        )
      )?.code,
    ).toBe("23503");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(adGroups)
        .where(eq(adGroups.connectionId, ads1[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(adGroups))).toHaveLength(1);
  });

  it("keeps one row per key, a creative with no ad group counted once", async () => {
    expect(
      (await asA((tx) => tx.insert(adDaily).values({ ...money(A), adGroupId: "g1", adId: "a1" })))
        ?.code,
    ).toBe("23505");
    // A LinkedIn creative has no ad group: once is fine, twice is a duplicate.
    const creative = { ...money(A), adGroupId: null, adId: "cr1" };
    expect(await asA((tx) => tx.insert(adDaily).values(creative))).toBeUndefined();
    expect((await asA((tx) => tx.insert(adDaily).values(creative)))?.code).toBe("23505");
    // Google's ad group actions have no ad, and one ad group action is one row.
    const groupAction = { ...action(A), adGroupId: "g1", adId: null };
    expect(await asA((tx) => tx.insert(adDetailActionDaily).values(groupAction))).toBeUndefined();
    expect((await asA((tx) => tx.insert(adDetailActionDaily).values(groupAction)))?.code).toBe(
      "23505",
    );
    // The folded tail is its own row beside a real search for "(other)".
    for (const folded of [true, false]) {
      expect(
        await asA((tx) =>
          tx.insert(adSearchTermDaily).values({
            ...money(A),
            adGroupId: "g1",
            searchTerm: "(other)",
            matchType: folded ? null : "BROAD",
            folded,
          }),
        ),
      ).toBeUndefined();
    }
  });

  it("keeps one campaign row of search share and one Performance Max term, with no ad group", async () => {
    // The seeded share row is the campaign's own (no ad group): a second is a duplicate.
    const share = {
      ...key(A),
      sourceTz: "UTC",
      impressions: 1,
      eligibleImpressions: "2",
      lostBudgetImpressions: "0",
      lostRankImpressions: "0",
      capped: true,
      runId: run,
    };
    expect((await asA((tx) => tx.insert(adSearchShareDaily).values(share)))?.code).toBe("23505");
    const pmax = {
      ...money(A),
      adGroupId: null,
      searchTerm: "trail shoes",
      matchType: "PERFORMANCE_MAX",
    };
    expect(await asA((tx) => tx.insert(adSearchTermDaily).values(pmax))).toBeUndefined();
    expect((await asA((tx) => tx.insert(adSearchTermDaily).values(pmax)))?.code).toBe("23505");
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const table of FACTS) {
      expect(
        (await asA((tx) => tx.execute(sql`update ${sql.raw(table)} set run_id = run_id`)))?.code,
        table,
      ).toBe("42501");
    }
  });

  it("refuses values the ADR doesn't allow", async () => {
    const bad = [
      // An unknown device.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(adDeviceDaily).values({ ...money(A), device: "WATCH" }),
      // A final URL with its query string.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(ads).values({
          workspaceId: A,
          connectionId: ads1[A] ?? "",
          adId: "a9",
          campaignId: "c1",
          name: "x",
          finalUrl: "https://example.com/?utm_source=x",
        }),
      // A folded row that names a term.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(adSearchTermDaily).values({
          ...money(A),
          adGroupId: "g2",
          searchTerm: "shoes",
          folded: true,
        }),
      // Fewer eligible impressions than impressions.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(adSearchShareDaily).values({
          ...key(A),
          adGroupId: "g9",
          sourceTz: "UTC",
          impressions: 10,
          eligibleImpressions: "5",
          lostBudgetImpressions: "0",
          lostRankImpressions: "0",
          capped: false,
          runId: run,
        }),
      // An action with neither an ad group nor an ad.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(adDetailActionDaily).values({ ...action(A), actionId: "lead" }),
      // A negative video count.
      (tx: Parameters<Parameters<typeof asA>[0]>[0]) =>
        tx.insert(adGroupDaily).values({ ...money(A), adGroupId: "g3", videoViews2s: -1 }),
    ];
    for (const insert of bad) expect((await asA(insert))?.code).toBe("23514");
  });
});
