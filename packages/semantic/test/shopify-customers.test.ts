// Shopify orders and sales by customer type, channel and last visit (ADR 0034), against a real
// database: new and returning orders and revenue, the returning rate over typed orders only, order
// dimensions on orders and sales alike, and tenant isolation.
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

interface Visit {
  customerOrderIndex: number | null;
  customerType: "new" | "returning" | null;
  salesChannel: string;
  utmSource: string | null;
}
const NEW: Visit = {
  customerOrderIndex: 1,
  customerType: "new",
  salesChannel: "Online Store",
  utmSource: "google",
};
const BACK: Visit = {
  customerOrderIndex: 4,
  customerType: "returning",
  salesChannel: "Online Store",
  utmSource: "klaviyo",
};
const POS: Visit = {
  customerOrderIndex: null,
  customerType: null,
  salesChannel: "Point of Sale",
  utmSource: null,
};

const day = { reportDate: "2026-03-02", reportTz: tz, currency: "USD", runId: run };
const order = (workspaceId: string, connectionId: string, orderId: string, v: Visit) => ({
  ...day,
  workspaceId,
  connectionId,
  orderId,
  processedAt: new Date("2026-03-02T15:00:00Z"),
  ...v,
});
const sale = (
  workspaceId: string,
  connectionId: string,
  orderId: string,
  lineType: string,
  amount: string,
  v: Visit,
) => ({
  ...day,
  workspaceId,
  connectionId,
  saleId: `${orderId}-${lineType}`,
  orderId,
  happenedAt: new Date("2026-03-02T15:00:00Z"),
  actionType: "order",
  lineType,
  quantity: lineType === "product" ? 1 : null,
  totalAmount: amount,
  totalDiscountBeforeTaxes: "0",
  totalTax: "0",
  ...v,
});

describe.runIf(adminUrl)("Shopify orders by customer type and last visit", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["orders", "revenue"],
        from: "2026-03-02",
        to: "2026-03-02",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_shopify_customers");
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
      await tx
        .insert(shopifyOrders)
        .values([
          order(A, shop, "o1", NEW),
          order(A, shop, "o2", NEW),
          order(A, shop, "o3", BACK),
          order(A, shop, "o4", POS),
        ]);
      await tx
        .insert(shopifySales)
        .values([
          sale(A, shop, "o1", "product", "40", NEW),
          sale(A, shop, "o1", "shipping", "5", NEW),
          sale(A, shop, "o2", "product", "20", NEW),
          sale(A, shop, "o3", "product", "100", BACK),
          sale(A, shop, "o4", "product", "30", POS),
        ]);
    });
    // Bravo's returning customer, in the same channel: only RLS keeps it out of Alpha's numbers.
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(shopifyOrders).values(order(B, shopB, "o1", BACK));
      await tx.insert(shopifySales).values(sale(B, shopB, "o1", "product", "900", BACK));
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts new and returning orders and revenue, the rate over typed orders only", async () => {
    const { rows } = await query({
      metrics: [
        "orders",
        "new_customer_orders",
        "returning_customer_orders",
        "returning_customer_rate",
        "revenue",
        "new_customer_revenue",
        "returning_customer_revenue",
      ],
    });
    expect(rows[0]?.values).toEqual({
      orders: "4",
      new_customer_orders: "2",
      returning_customer_orders: "1",
      // One of the three orders with a type; the point-of-sale order counts in neither part.
      returning_customer_rate: "33.33333333333333333333333333333333",
      revenue: "190",
      // Shipping is no part of net sales, by customer type or not.
      new_customer_revenue: "60",
      returning_customer_revenue: "100",
    });
  });

  it("splits orders, sales and AOV by customer type, unknown under (not set)", async () => {
    const { rows } = await query({
      metrics: ["orders", "revenue", "aov"],
      groupBy: "order.customer_type",
    });
    expect(rows.map((r) => [r.dimensions?.["order.customer_type"], r.values])).toEqual([
      ["new", { orders: "2", revenue: "60", aov: "30" }],
      ["returning", { orders: "1", revenue: "100", aov: "100" }],
      [null, { orders: "1", revenue: "30", aov: "30" }],
    ]);
  });

  it("splits by sales channel and filters by UTM source", async () => {
    const byChannel = await query({ groupBy: "order.sales_channel" });
    expect(byChannel.rows.map((r) => [r.dimensions?.["order.sales_channel"], r.values])).toEqual([
      ["Online Store", { orders: "3", revenue: "160" }],
      ["Point of Sale", { orders: "1", revenue: "30" }],
    ]);
    const google = await query({ filter: { dimension: "order.utm_source", values: ["google"] } });
    expect(google.rows.map((r) => r.values)).toEqual([{ orders: "2", revenue: "60" }]);
  });

  it("can't split orders by product, but can split sales by both", async () => {
    const { rows, warnings } = await query({
      metrics: ["orders", "units_sold"],
      groupBy: "product.title",
      filter: { dimension: "order.customer_type", values: ["returning"] },
    });
    expect(rows.map((r) => r.values)).toEqual([{ orders: null, units_sold: "1" }]);
    expect(warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "orders",
      input: "orders",
      dimension: "product.title",
    });
  });

  it("keeps each workspace's customers to itself", async () => {
    const { rows } = await query(
      { metrics: ["returning_customer_orders", "returning_customer_revenue"] },
      B,
      brandB,
    );
    expect(rows[0]?.values).toEqual({
      returning_customer_orders: "1",
      returning_customer_revenue: "900",
    });
    await expect(query({}, A, brandB)).rejects.toThrow();
  });
});
