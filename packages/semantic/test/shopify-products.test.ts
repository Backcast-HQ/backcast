// Shopify sales by product (ADR 0034), against a real database: sales, units and returns split by
// product, vendor and SKU, orders left out with a warning, a filter, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  shopifyOrders,
  shopifySales,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const shop = randomUUID();
const shopB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const BEANS = { productTitle: "House Blend", vendor: "Demo Roasters", sku: "HB-1" };
const MUG = { productTitle: "Ceramic Mug", vendor: "Brewline", sku: "MUG-1" };
const NONE = { productTitle: null, vendor: null, sku: null };

const sale = (
  workspaceId: string,
  connectionId: string,
  saleId: string,
  orderId: string,
  lineType: string,
  actionType: string,
  quantity: number | null,
  amount: string,
  product: { productTitle: string | null; vendor: string | null; sku: string | null },
) => ({
  workspaceId,
  connectionId,
  reportDate: "2026-03-02",
  saleId,
  orderId,
  happenedAt: new Date("2026-03-02T15:00:00Z"),
  reportTz: tz,
  currency: "USD",
  actionType,
  lineType,
  quantity,
  totalAmount: amount,
  totalDiscountBeforeTaxes: "0",
  totalTax: "0",
  ...product,
  runId: run,
});

describe.runIf(adminUrl)("Shopify sales by product", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["revenue", "units_sold", "returns", "net_units"],
        from: "2026-03-02",
        to: "2026-03-02",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_shopify_products");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brandId, conn] of [
      [A, "alpha", brand, shop],
      [B, "bravo", brandB, shopB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of ["wh.shopify_sales", "wh.shopify_orders"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: slug,
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId,
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(shopifyOrders).values(
        ["o1", "o2"].map((orderId) => ({
          workspaceId: A,
          connectionId: shop,
          reportDate: "2026-03-02",
          orderId,
          processedAt: new Date("2026-03-02T15:00:00Z"),
          reportTz: tz,
          currency: "USD",
          runId: run,
        })),
      );
      await tx
        .insert(shopifySales)
        .values([
          sale(A, shop, "s1", "o1", "product", "order", 2, "40", BEANS),
          sale(A, shop, "s2", "o1", "product", "order", 1, "12", MUG),
          sale(A, shop, "s3", "o1", "shipping", "order", null, "5", NONE),
          sale(A, shop, "s4", "o2", "product", "order", 1, "20", BEANS),
          sale(A, shop, "s5", "o2", "product", "return", -1, "-20", BEANS),
        ]);
    });
    // Bravo sells the same product under the same SKU: only RLS keeps it out of Alpha's numbers.
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(shopifySales)
        .values(sale(B, shopB, "s1", "o1", "product", "order", 9, "900", BEANS)),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits sales, units and returns by product, shipping under (not set)", async () => {
    const { rows } = await query({ groupBy: "product.title" });
    expect(rows.map((r) => [r.dimensions?.["product.title"], r.values])).toEqual([
      ["Ceramic Mug", { revenue: "12", units_sold: "1", returns: "0", net_units: "1" }],
      ["House Blend", { revenue: "40", units_sold: "3", returns: "-20", net_units: "2" }],
      // The shipping line: a row the shop reported that none of these counts.
      [null, { revenue: "0", units_sold: "0", returns: "0", net_units: "0" }],
    ]);
    const byVendor = await query({ metrics: ["units_sold"], groupBy: "product.vendor" });
    expect(byVendor.rows.map((r) => [r.dimensions?.["product.vendor"], r.values])).toEqual([
      ["Brewline", { units_sold: "1" }],
      ["Demo Roasters", { units_sold: "3" }],
      [null, { units_sold: "0" }],
    ]);
  });

  it("filters by SKU", async () => {
    const { rows } = await query({
      metrics: ["revenue", "taxes", "units_sold"],
      filter: { dimension: "product.sku", values: ["MUG-1"] },
    });
    expect(rows.map((r) => r.values)).toEqual([{ revenue: "12", taxes: "0", units_sold: "1" }]);
  });

  it("leaves orders, AOV and units per order out of a product split, with a warning, never 0", async () => {
    const { rows, warnings } = await query({
      metrics: ["orders", "aov", "units_per_order", "revenue"],
      groupBy: "product.title",
    });
    expect(rows.map((r) => r.values.orders)).toEqual([null, null, null]);
    expect(rows.map((r) => r.values.aov)).toEqual([null, null, null]);
    expect(rows.map((r) => r.values.units_per_order)).toEqual([null, null, null]);
    expect(warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "orders",
      input: "orders",
      dimension: "product.title",
    });
    // Unsplit, orders count as before.
    const total = await query({ metrics: ["orders", "revenue"] });
    expect(total.rows[0]?.values).toEqual({ orders: "2", revenue: "52" });
  });

  it("keeps each workspace's products to itself", async () => {
    const { rows } = await query({ metrics: ["units_sold"], groupBy: "product.title" }, B, brandB);
    expect(rows.map((r) => [r.dimensions?.["product.title"], r.values])).toEqual([
      ["House Blend", { units_sold: "9" }],
    ]);
    // Alpha can't reach Bravo's brand at all.
    await expect(query({ groupBy: "product.title" }, A, brandB)).rejects.toThrow();
  });
});
