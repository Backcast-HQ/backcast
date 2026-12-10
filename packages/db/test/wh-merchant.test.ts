// wh.merchant_* (migration 0041, ADR 0022): tenant isolation, exact amounts, null conversions on
// paid rows, and the checks.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  merchantPerformanceDaily,
  merchantProductDaily,
  merchantProducts,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const total = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof merchantPerformanceDaily.$inferInsert> = {},
): typeof merchantPerformanceDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-11-05",
  marketingMethod: "ORGANIC",
  customerCountry: "US",
  sourceTz: "America/New_York",
  clicks: 41,
  impressions: 5210,
  conversions: "2.5",
  conversionValue: "123456789012.345678",
  currency: "USD",
  currencyKey: "USD",
  runId: randomUUID(),
  ...over,
});

const product = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof merchantProductDaily.$inferInsert> = {},
): typeof merchantProductDaily.$inferInsert => ({
  ...total(workspaceId, connectionId),
  offerId: "sku-1",
  ...over,
});

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("wh merchant", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_merchant");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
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
          id: c,
          brandId: brand,
          provider: "merchant-center",
          externalAccountId: `1000${slug.length}`,
          name: slug,
        });
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        for (const t of ["wh.merchant_performance_daily", "wh.merchant_product_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-11-01', '2026-11-30')`,
          );
        }
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(merchantPerformanceDaily).values(total(ws, c));
        await tx.insert(merchantProductDaily).values(product(ws, c));
        await tx
          .insert(merchantProducts)
          .values({ workspaceId: ws, connectionId: c, offerId: "sku-1", title: "Widget" });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of [merchantPerformanceDaily, merchantProductDaily, merchantProducts]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(table));
      expect(rows.map((r) => r.workspaceId)).toEqual([A]);
    }
    for (const t of ["merchant_performance_daily", "merchant_product_daily", "merchant_products"]) {
      expect((await raw.query(`select * from wh.${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    const other = { date: "2026-11-06" };
    expect(
      (await asA((tx) => tx.insert(merchantPerformanceDaily).values(total(B, connB, other))))?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(merchantPerformanceDaily).values(total(A, connB, other))))?.code,
    ).toBe("23503");
    expect(
      (await asA((tx) => tx.insert(merchantProductDaily).values(product(B, connB, other))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx.insert(merchantProducts).values({ workspaceId: B, connectionId: connB, offerId: "x" }),
        )
      )?.code,
    ).toBe("42501");
    const deleted = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(merchantPerformanceDaily)
        .where(eq(merchantPerformanceDaily.connectionId, connB))
        .returning(),
    );
    expect(deleted).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(B, (tx) => tx.select().from(merchantPerformanceDaily)),
    ).toHaveLength(1);
  });

  it("keeps amounts and fractional conversions exact", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(merchantPerformanceDaily),
    );
    expect(row?.conversionValue).toBe("123456789012.345678");
    expect(row?.conversions).toBe("2.5");
  });

  it("stores a Shopping row with no conversions as null, not 0", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(merchantPerformanceDaily).values(
        total(A, connA, {
          marketingMethod: "ADS",
          conversions: null,
          conversionValue: null,
          currency: null,
          currencyKey: "",
        }),
      ),
    );
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select()
        .from(merchantPerformanceDaily)
        .where(eq(merchantPerformanceDaily.marketingMethod, "ADS")),
    );
    expect(row).toMatchObject({ conversions: null, conversionValue: null, currency: null });
  });

  it("keeps one key's two currencies as two rows, and a zero value without one", async () => {
    await asA((tx) =>
      tx.insert(merchantPerformanceDaily).values([
        total(A, connA, {
          date: "2026-11-08",
          conversionValue: "10",
          currency: "EUR",
          currencyKey: "EUR",
        }),
        total(A, connA, {
          date: "2026-11-08",
          conversionValue: "20",
          currency: "GBP",
          currencyKey: "GBP",
        }),
        total(A, connA, {
          date: "2026-11-08",
          conversionValue: "0",
          currency: null,
          currencyKey: "",
        }),
      ]),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select()
        .from(merchantPerformanceDaily)
        .where(eq(merchantPerformanceDaily.date, "2026-11-08")),
    );
    expect(rows.map((r) => r.currencyKey).sort()).toEqual(["", "EUR", "GBP"]);
    // The same currency twice is still one row.
    expect(
      (
        await asA((tx) =>
          tx
            .insert(merchantPerformanceDaily)
            .values(total(A, connA, { date: "2026-11-08", currency: "EUR", currencyKey: "EUR" })),
        )
      )?.code,
    ).toBe("23505");
  });

  it("rejects bad methods, countries, zones, negatives and a value with no currency", async () => {
    for (const over of [
      { marketingMethod: "organic" },
      { customerCountry: "us" },
      { sourceTz: "CET+1" },
      { clicks: -1 },
      { conversions: "-1" },
      { conversionValue: "-0.01" },
      { currency: "usd" },
      { currency: null },
      { currency: null, currencyKey: "" },
      { currencyKey: "EUR" },
    ]) {
      expect(
        (
          await asA((tx) =>
            tx
              .insert(merchantPerformanceDaily)
              .values(total(A, connA, { date: "2026-11-07", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    expect(
      (
        await asA((tx) =>
          tx.insert(merchantProductDaily).values(product(A, connA, { offerId: "" })),
        )
      )?.code,
    ).toBe("23514");
  });

  it("goes with its connection", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, connB)),
    );
    for (const table of [merchantPerformanceDaily, merchantProductDaily, merchantProducts]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
  });
});
