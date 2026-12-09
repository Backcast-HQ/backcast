// Shopify's sales model in wh (migration 0007): isolation, restatement by order across months,
// returns as negative lines, and no customer identifiers beyond a hash.
import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  connections,
  postgresError,
  shopifyOrders,
  shopifySales,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();
const customer = createHash("sha256").update("test-key:gid://shopify/Customer/1").digest("hex");

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const sale = (
  workspaceId: string,
  connectionId: string,
  saleId: string,
  reportDate: string,
  over: Partial<typeof shopifySales.$inferInsert> = {},
): typeof shopifySales.$inferInsert => ({
  workspaceId,
  connectionId,
  reportDate,
  saleId,
  orderId: "o1",
  happenedAt: new Date(`${reportDate}T18:00:00Z`),
  reportTz: "America/New_York",
  currency: "USD",
  actionType: "order",
  lineType: "product",
  quantity: 1,
  totalAmount: "108.00",
  totalDiscountBeforeTaxes: "10.00",
  totalTax: "8.00",
  runId: run,
  ...over,
});

const order = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof shopifyOrders.$inferInsert> = {},
): typeof shopifyOrders.$inferInsert => ({
  workspaceId,
  connectionId,
  reportDate: "2026-01-10",
  orderId: "o1",
  processedAt: new Date("2026-01-10T18:00:00Z"),
  reportTz: "America/New_York",
  currency: "USD",
  sourceName: "web",
  customerKey: customer,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh Shopify sales and orders", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_shopify");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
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
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          clientId: client,
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
      });
      // Partitions in their own short transaction, before the load, as the loader does.
      for (const table of ["wh.shopify_sales", "wh.shopify_orders"]) {
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-03-31')`,
          ),
        );
      }
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(shopifySales).values(sale(ws, c, "s1", "2026-01-10"));
        await tx.insert(shopifyOrders).values(order(ws, c));
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const seen = await conn.tenant.withWorkspace(A, async (tx) => ({
      sales: (await tx.select().from(shopifySales)).map((r) => r.connectionId),
      orders: (await tx.select().from(shopifyOrders)).map((r) => r.connectionId),
    }));
    expect(seen).toEqual({ sales: [connA], orders: [connA] });
    for (const table of ["wh.shopify_sales", "wh.shopify_orders"]) {
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(shopifySales).values(sale(B, connB, "s9", "2026-01-11"))))?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(shopifyOrders).values(order(B, connB, { orderId: "o9" }))))
        ?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(shopifyOrders).values(order(A, connB, { orderId: "o9" }))))
        ?.code,
    ).toBe("23503");
    await conn.tenant.withWorkspace(A, async (tx) => {
      const results = [
        await tx.delete(shopifySales).where(eq(shopifySales.connectionId, connB)).returning(),
        await tx.delete(shopifyOrders).where(eq(shopifyOrders.connectionId, connB)).returning(),
      ];
      expect(results).toEqual([[], []]);
    });
    const b = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(shopifySales));
    expect(b).toHaveLength(1);
  });

  it("restates an order across months: a return lands on its own day as a negative line", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      // The loader's replaceGroups: every line of o1, whatever day it falls on.
      await tx
        .delete(shopifySales)
        .where(and(eq(shopifySales.connectionId, connA), eq(shopifySales.orderId, "o1")));
      await tx.insert(shopifySales).values([
        sale(A, connA, "s1", "2026-01-10"),
        sale(A, connA, "s2", "2026-03-02", {
          actionType: "return",
          totalAmount: "-54.00",
          totalDiscountBeforeTaxes: "-5.00",
          totalTax: "-4.00",
          quantity: -1,
        }),
      ]);
    });
    const byMonth = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          month: sql<string>`to_char(${shopifySales.reportDate}, 'YYYY-MM')`,
          total: sql<string>`sum(${shopifySales.totalAmount})`,
        })
        .from(shopifySales)
        .groupBy(sql`1`)
        .orderBy(sql`1`),
    );
    expect(byMonth).toEqual([
      { month: "2026-01", total: "108.000000" },
      { month: "2026-03", total: "-54.000000" },
    ]);
  });

  it("replaces an order's rows on every day, so a zone change can't double count", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      // 06:00 UTC on 1 February: still 31 January in Los Angeles.
      const happenedAt = new Date("2026-02-01T06:00:00Z");
      await tx
        .insert(shopifySales)
        .values(sale(A, connA, "s5", "2026-02-01", { orderId: "o5", happenedAt, reportTz: "UTC" }));
      // The client moves to Los Angeles: the order is deleted by id on every day, then reinserted.
      await tx
        .delete(shopifySales)
        .where(and(eq(shopifySales.connectionId, connA), eq(shopifySales.orderId, "o5")));
      await tx.insert(shopifySales).values(
        sale(A, connA, "s5", "2026-01-31", {
          orderId: "o5",
          happenedAt,
          reportTz: "America/Los_Angeles",
        }),
      );
    });
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(shopifySales).where(eq(shopifySales.orderId, "o5")),
    );
    expect(rows.map((r) => [r.saleId, r.reportDate])).toEqual([["s5", "2026-01-31"]]);
  });

  it("stores line types verbatim, including ones Shopify adds later", async () => {
    for (const lineType of ["fee", "write_off"]) {
      expect(
        await asA((tx) =>
          tx
            .insert(shopifySales)
            .values(sale(A, connA, `s-${lineType}`, "2026-01-12", { lineType })),
        ),
      ).toBeUndefined();
    }
  });

  it("stores only a hashed customer key, and checks line and action types", async () => {
    for (const customerKey of ["jane@example.com", "gid://shopify/Customer/1", "ABC"]) {
      const f = await asA((tx) =>
        tx
          .insert(shopifyOrders)
          .values(order(A, connA, { orderId: `o-${customerKey}`, customerKey })),
      );
      expect(f?.code, customerKey).toBe("23514");
    }
    const guest = await asA((tx) =>
      tx.insert(shopifyOrders).values(order(A, connA, { orderId: "o-guest", customerKey: null })),
    );
    expect(guest).toBeUndefined();
    for (const over of [
      { lineType: "FEE" },
      { actionType: "re turn" },
      { reportTz: "-05:00" },
      // 18:00 UTC on 12 January is the 12th in New York, so the 13th is the wrong day.
      { happenedAt: new Date("2026-01-13T18:00:00Z") },
    ]) {
      const f = await asA((tx) =>
        tx
          .insert(shopifySales)
          .values(sale(A, connA, `s-${JSON.stringify(over)}`, "2026-01-12", over)),
      );
      expect(f?.code, JSON.stringify(over)).toBe("23514");
    }
  });
});
