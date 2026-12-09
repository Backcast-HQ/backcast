// wh ad facts and FX rates (migration 0006): tenant isolation, read-only reference data, exact
// money and the checks that keep measures honest.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  clients,
  connect,
  connections,
  fxRates,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const day = (workspaceId: string, connectionId: string, date: string, spend: string) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "c1",
  sourceTz: "America/Chicago",
  currency: "USD",
  impressions: 1000,
  clicks: 10,
  spend,
  conversions: "1.5",
  conversionsValue: "99.99",
  runId: run,
});

describe.runIf(adminUrl)("wh ad facts and FX rates", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  let admin: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ads");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      `insert into wh.fx_rates values ('2026-01-05', 'EUR', 'USD', 1.0412345678, 'ecb')`,
    );
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const client = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          clientId: client,
          provider: "google-ads",
          externalAccountId: `${slug}-123`,
          name: slug,
        });
        for (const table of ["wh.ad_campaign_daily", "wh.ad_conversion_action_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-01-31')`,
          );
        }
        await tx
          .insert(adCampaigns)
          .values({ workspaceId: ws, connectionId: c, campaignId: "c1", name: `${slug} brand` });
        await tx
          .insert(adCampaignDaily)
          .values([day(ws, c, "2026-01-05", "0.1"), day(ws, c, "2026-01-06", "0.2")]);
        await tx.insert(adConversionActionDaily).values({
          workspaceId: ws,
          connectionId: c,
          date: "2026-01-05",
          campaignId: "c1",
          actionId: "customers/1/conversionActions/7",
          actionCategory: "PURCHASE",
          sourceTz: "America/Chicago",
          currency: "USD",
          conversions: "1",
          conversionsValue: "99.99",
          runId: run,
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const seen = await conn.tenant.withWorkspace(A, async (tx) => ({
      campaigns: (await tx.select().from(adCampaigns)).map((r) => r.name),
      days: (await tx.select().from(adCampaignDaily)).map((r) => r.connectionId),
      actions: (await tx.select().from(adConversionActionDaily)).map((r) => r.connectionId),
    }));
    expect(seen).toEqual({ campaigns: ["alpha brand"], days: [connA, connA], actions: [connA] });
    for (const table of [
      "wh.ad_campaigns",
      "wh.ad_campaign_daily",
      "wh.ad_conversion_action_daily",
    ]) {
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(adCampaignDaily).values(day(B, connB, "2026-01-07", "1"))))
        ?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(adCampaignDaily).values(day(A, connB, "2026-01-07", "1"))))
        ?.code,
    ).toBe("23503");
    await conn.tenant.withWorkspace(A, async (tx) => {
      const results = [
        await tx
          .update(adCampaigns)
          .set({ name: "x" })
          .where(eq(adCampaigns.connectionId, connB))
          .returning(),
        await tx.delete(adCampaigns).where(eq(adCampaigns.connectionId, connB)).returning(),
        await tx.delete(adCampaignDaily).where(eq(adCampaignDaily.connectionId, connB)).returning(),
        await tx
          .delete(adConversionActionDaily)
          .where(eq(adConversionActionDaily.connectionId, connB))
          .returning(),
      ];
      expect(results).toEqual([[], [], [], []]);
    });
    const bDays = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaignDaily));
    expect(bDays).toHaveLength(2);
  });

  it("adds money exactly", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ spend: sql<string>`sum(${adCampaignDaily.spend})` }).from(adCampaignDaily),
    );
    expect(row?.spend).toBe("0.300000"); // 0.1 + 0.2, not 0.30000000000000004
  });

  it("lets the app read FX rates but never change them", async () => {
    const rates = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(fxRates));
    expect(rates.map((r) => r.rate)).toEqual(["1.0412345678"]);
    const f = await asA((tx) =>
      tx
        .insert(fxRates)
        .values({ date: "2026-01-06", base: "EUR", quote: "USD", rate: "1.04", source: "x" }),
    );
    expect(f?.code).toBe("42501");
    expect((await raw.query("select count(*)::int as n from wh.fx_rates")).rows).toEqual([
      { n: 1 },
    ]);
  });

  it("rejects negative counts and spend, bad currencies, zones and categories", async () => {
    const bad = [
      { ...day(A, connA, "2026-01-08", "-1") },
      { ...day(A, connA, "2026-01-09", "1"), clicks: -1 },
      { ...day(A, connA, "2026-01-10", "1"), currency: "usd" },
      { ...day(A, connA, "2026-01-11", "1"), sourceTz: "-06:00" },
    ];
    for (const row of bad) {
      expect(
        (await asA((tx) => tx.insert(adCampaignDaily).values(row)))?.code,
        JSON.stringify(row),
      ).toBe("23514");
    }
    const f = await asA((tx) =>
      tx.insert(adConversionActionDaily).values({
        workspaceId: A,
        connectionId: connA,
        date: "2026-01-12",
        campaignId: "c1",
        actionId: "customers/1/conversionActions/8",
        actionCategory: "lead form",
        sourceTz: "UTC",
        currency: "USD",
        conversions: "1",
        conversionsValue: "0",
        runId: run,
      }),
    );
    expect(f?.code).toBe("23514");
    const fx = postgresError(
      await admin
        .query(`insert into wh.fx_rates values ('2026-01-06', 'USD', 'USD', 1, 'ecb')`)
        .then(
          () => undefined,
          (e: unknown) => e,
        ),
    );
    expect(fx?.code).toBe("23514");
  });

  it("keeps a renamed action's history together, and same-named actions apart", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(adConversionActions).values([
        {
          workspaceId: A,
          connectionId: connA,
          actionId: "customers/1/conversionActions/7",
          name: "Purchase",
        },
        {
          workspaceId: A,
          connectionId: connA,
          actionId: "customers/9/conversionActions/3",
          name: "Purchase",
        },
      ]);
      await tx
        .update(adConversionActions)
        .set({ name: "Website purchase" })
        .where(eq(adConversionActions.actionId, "customers/1/conversionActions/7"));
    });
    const named = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          name: adConversionActions.name,
          conversions: adConversionActionDaily.conversions,
        })
        .from(adConversionActionDaily)
        .leftJoin(
          adConversionActions,
          sql`${adConversionActions.workspaceId} = ${adConversionActionDaily.workspaceId}
            and ${adConversionActions.connectionId} = ${adConversionActionDaily.connectionId}
            and ${adConversionActions.actionId} = ${adConversionActionDaily.actionId}`,
        ),
    );
    expect(named).toEqual([{ name: "Website purchase", conversions: "1.000000" }]);
  });

  it("restates a window by delete and insert", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx
        .delete(adCampaignDaily)
        .where(
          sql`${adCampaignDaily.connectionId} = ${connA} and ${adCampaignDaily.date} between '2026-01-05' and '2026-01-06'`,
        );
      await tx.insert(adCampaignDaily).values(day(A, connA, "2026-01-05", "5.25"));
    });
    const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(adCampaignDaily));
    expect(rows.map((r) => [r.date, r.spend])).toEqual([["2026-01-05", "5.250000"]]);
  });
});
