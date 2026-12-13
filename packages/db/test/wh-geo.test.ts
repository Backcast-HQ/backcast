// Region and country (migration 0061, ADR 0031): GA4 sessions by place, and Shopify orders and
// sales with their order's place. Tenant isolation on the new table, one row per place with an
// unknown place counted once, and the checks that keep places to codes and names.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  shopifyOrders,
  shopifySales,
  webGeoDaily,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ga4 = { [A]: randomUUID(), [B]: randomUUID() };
const shop = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const geo = (
  workspaceId: string,
  over: Partial<typeof webGeoDaily.$inferInsert> = {},
): typeof webGeoDaily.$inferInsert => ({
  workspaceId,
  connectionId: ga4[workspaceId] ?? "",
  date: "2026-01-05",
  countryCode: "US",
  region: "California",
  channelGroup: "Paid Search",
  sourceTz: "America/Chicago",
  currency: "USD",
  sessions: 100,
  engagedSessions: 60,
  screenPageViews: 250,
  keyEvents: "3",
  totalRevenue: "120.10",
  userEngagementSeconds: 4200,
  runId: run,
  ...over,
});

const order = (
  workspaceId: string,
  over: Partial<typeof shopifyOrders.$inferInsert> = {},
): typeof shopifyOrders.$inferInsert => ({
  workspaceId,
  connectionId: shop[workspaceId] ?? "",
  reportDate: "2026-01-05",
  orderId: "gid://shopify/Order/1",
  processedAt: new Date("2026-01-05T15:00:00Z"),
  reportTz: "UTC",
  currency: "USD",
  countryCode: "US",
  regionCode: "CA",
  region: "California",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh region and country", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_geo");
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
        for (const [id, provider] of [
          [ga4[ws], "ga4"],
          [shop[ws], "shopify"],
        ] as const) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id: id ?? "",
            brandId: brand,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: slug,
          });
        }
      });
      for (const table of ["wh.web_geo_daily", "wh.shopify_orders", "wh.shopify_sales"]) {
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-01-31')`,
          ),
        );
      }
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(webGeoDaily)
          .values([geo(ws), geo(ws, { countryCode: null, region: null, sessions: 4 })]);
        await tx.insert(shopifyOrders).values(order(ws));
        await tx.insert(shopifySales).values({
          workspaceId: ws,
          connectionId: shop[ws] ?? "",
          reportDate: "2026-01-05",
          saleId: "gid://shopify/Sale/1",
          orderId: "gid://shopify/Order/1",
          happenedAt: new Date("2026-01-05T15:00:00Z"),
          reportTz: "UTC",
          currency: "USD",
          actionType: "order",
          lineType: "product",
          quantity: 1,
          totalAmount: "20.00",
          totalDiscountBeforeTaxes: "0",
          totalTax: "0",
          countryCode: "US",
          regionCode: "CA",
          region: "California",
          runId: run,
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own places, and nothing with no workspace set", async () => {
    for (const table of ["wh.web_geo_daily", "wh.shopify_orders", "wh.shopify_sales"]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(sql`select distinct workspace_id from ${sql.raw(table)}`),
      );
      expect(rows.rows, table).toEqual([{ workspace_id: A }]);
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(webGeoDaily).values(geo(B, { date: "2026-01-06" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx.insert(webGeoDaily).values(geo(A, { connectionId: ga4[B] ?? "", date: "2026-01-06" })),
        )
      )?.code,
    ).toBe("23503");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(webGeoDaily)
        .where(eq(webGeoDaily.connectionId, ga4[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(webGeoDaily))).toHaveLength(
      2,
    );
  });

  it("keeps one row per place and channel, an unknown place included", async () => {
    expect((await asA((tx) => tx.insert(webGeoDaily).values(geo(A, { sessions: 1 }))))?.code).toBe(
      "23505",
    );
    expect(
      (
        await asA((tx) =>
          tx.insert(webGeoDaily).values(geo(A, { countryCode: null, region: null, sessions: 1 })),
        )
      )?.code,
    ).toBe("23505");
    // The same region name in another channel, or another country, is its own row.
    expect(
      await asA((tx) => tx.insert(webGeoDaily).values(geo(A, { channelGroup: "Direct" }))),
    ).toBeUndefined();
  });

  it("takes only a country code and a state or province, never a full name or code", async () => {
    for (const bad of [
      geo(A, { date: "2026-01-07", countryCode: "us" }),
      geo(A, { date: "2026-01-07", region: "" }),
    ]) {
      expect((await asA((tx) => tx.insert(webGeoDaily).values(bad)))?.code).toBe("23514");
    }
    for (const bad of [
      order(A, { orderId: "x1", countryCode: "U" }),
      order(A, { orderId: "x2", regionCode: "california" }),
    ]) {
      expect((await asA((tx) => tx.insert(shopifyOrders).values(bad)))?.code).toBe("23514");
    }
    expect(
      await asA((tx) =>
        tx
          .insert(shopifyOrders)
          .values(order(A, { orderId: "x3", countryCode: null, regionCode: null, region: null })),
      ),
    ).toBeUndefined();
  });
});
