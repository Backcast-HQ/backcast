// Distinct customers and cohorts (ADR 0034), against a real database: customers counted once per
// period and group across a workspace's stores, never summed from days; the per-customer rates;
// the cohort looked up from a customer's first order; and tenant isolation, both in the counts
// and in the cohort lookup.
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
const shop2 = randomUUID();
const shopB = randomUUID();
// Another of Alpha's brands: its own customers, even with the same key.
const brand2 = randomUUID();
const shop3 = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const K1 = "1".repeat(64); // first order in February, then two in March (one in each store)
const K2 = "2".repeat(64); // first order in March, back a week later
const K3 = "3".repeat(64); // a returning customer whose first order isn't loaded

interface Placed {
  ws: string;
  conn: string;
  id: string;
  date: string;
  key: string | null;
  index: number | null;
  product?: string;
  utm?: string;
}
const typeOf = (index: number | null) =>
  index === null ? null : index === 1 ? ("new" as const) : ("returning" as const);
const order = (p: Placed) => ({
  workspaceId: p.ws,
  connectionId: p.conn,
  orderId: p.id,
  reportDate: p.date,
  reportTz: tz,
  currency: "USD",
  runId: run,
  processedAt: new Date(`${p.date}T15:00:00Z`),
  customerKey: p.key,
  customerOrderIndex: p.index,
  utmSource: p.utm ?? null,
  customerType: typeOf(p.index),
});
const sale = (p: Placed) => ({
  workspaceId: p.ws,
  connectionId: p.conn,
  saleId: `${p.id}-product`,
  orderId: p.id,
  reportDate: p.date,
  reportTz: tz,
  currency: "USD",
  runId: run,
  happenedAt: new Date(`${p.date}T15:00:00Z`),
  actionType: "order",
  lineType: "product",
  quantity: 1,
  totalAmount: "10",
  totalDiscountBeforeTaxes: "0",
  totalTax: "0",
  productTitle: p.product ?? "Sock",
  customerKey: p.key,
  customerType: typeOf(p.index),
});

const placed: Placed[] = [
  { ws: A, conn: shop, id: "a1", date: "2026-02-10", key: K1, index: 1, product: "Boot" },
  { ws: A, conn: shop, id: "a2", date: "2026-03-02", key: K1, index: 2, product: "Boot" },
  { ws: A, conn: shop2, id: "a3", date: "2026-03-05", key: K1, index: 3 },
  { ws: A, conn: shop, id: "a4", date: "2026-03-02", key: K2, index: 1, product: "Boot" },
  { ws: A, conn: shop, id: "a5", date: "2026-03-09", key: K2, index: 2 },
  { ws: A, conn: shop, id: "a6", date: "2026-03-03", key: K3, index: 5, utm: "\t" },
  // A guest checkout: an order, but no customer.
  { ws: A, conn: shop, id: "a7", date: "2026-03-04", key: null, index: null },
  // K2 first bought from Alpha's other brand in January: Alpha's first brand still sees them new
  // in March, and the other brand's numbers are its own.
  { ws: A, conn: shop3, id: "c1", date: "2026-01-20", key: K2, index: 1 },
  // Bravo's K1 is another workspace's person, and its K3 first ordered in January: neither may
  // reach Alpha's counts or cohorts.
  { ws: B, conn: shopB, id: "b1", date: "2026-03-02", key: K1, index: 2 },
  { ws: B, conn: shopB, id: "b2", date: "2026-01-15", key: K3, index: 1 },
];

describe.runIf(adminUrl)("Shopify distinct customers and cohorts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["customers"],
        from: "2026-03-02",
        to: "2026-03-09",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_shopify_distinct");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brandId, conns] of [
      [A, "alpha", brand, [shop, shop2]],
      [A, "alpha2", brand2, [shop3]],
      [B, "bravo", brandB, [shopB]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        if (slug !== "alpha2") {
          for (const table of ["wh.shopify_sales", "wh.shopify_orders"]) {
            await tx.execute(
              sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-03-31')`,
            );
          }
          await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        }
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: slug,
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        for (const [i, id] of conns.entries()) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId,
            provider: "shopify",
            externalAccountId: `${slug}${i}.myshopify.com`,
            name: `${slug} ${i}`,
          });
        }
        const own = placed.filter((p) => (conns as readonly string[]).includes(p.conn));
        await tx.insert(shopifyOrders).values(own.map(order));
        await tx.insert(shopifySales).values(own.map(sale));
      });
    }
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts each customer once in a period, across stores, with the per-customer rates", async () => {
    const { rows } = await query({
      metrics: [
        "orders",
        "customers",
        "returning_customers",
        "keyed_orders",
        "keyed_revenue",
        "orders_per_customer",
        "revenue_per_customer",
        "returning_customer_share",
      ],
    });
    expect(rows[0]?.values).toEqual({
      orders: "6",
      // K1 in both stores is one customer; the guest is none.
      customers: "3",
      returning_customers: "3",
      keyed_orders: "5",
      keyed_revenue: "50",
      orders_per_customer: "1.666666666666666666666666666666667",
      revenue_per_customer: "16.66666666666666666666666666666667",
      returning_customer_share: "100",
    });
  });

  it("never sums days: a week's customers are fewer than its days' added up", async () => {
    const daily = await query({
      metrics: ["customers", "returning_customers"],
      to: "2026-03-08",
      granularity: "day",
    });
    expect(
      daily.rows.map((r) => [r.from, r.values.customers, r.values.returning_customers]),
    ).toEqual([
      ["2026-03-02", "2", "1"],
      ["2026-03-03", "1", "1"],
      // The guest's day was reported: 0 customers, not missing.
      ["2026-03-04", "0", "0"],
      ["2026-03-05", "1", "1"],
      ["2026-03-06", null, null],
      ["2026-03-07", null, null],
      ["2026-03-08", null, null],
    ]);
    const total = await query({
      metrics: ["customers", "returning_customers", "returning_customer_share"],
      to: "2026-03-08",
    });
    // Four customer-days, three customers; K2 isn't back until the 9th.
    expect(total.rows[0]?.values).toEqual({
      customers: "3",
      returning_customers: "2",
      returning_customer_share: "66.66666666666666666666666666666667",
    });
  });

  it("splits by cohort, the month of a customer's first order, unknown under (not set)", async () => {
    const { rows } = await query({
      metrics: ["customers", "orders", "revenue"],
      groupBy: "customer.cohort",
    });
    expect(rows.map((r) => [r.dimensions?.["customer.cohort"], r.values])).toEqual([
      ["2026-02", { customers: "1", orders: "2", revenue: "20" }],
      ["2026-03", { customers: "1", orders: "2", revenue: "20" }],
      // K3, whose first order isn't loaded here (Bravo's January one doesn't count), and the guest.
      [null, { customers: "1", orders: "2", revenue: "20" }],
    ]);
  });

  it("counts customers once per customer type, and filters by cohort", async () => {
    const byType = await query({ groupBy: "order.customer_type" });
    expect(byType.rows.map((r) => [r.dimensions?.["order.customer_type"], r.values])).toEqual([
      ["new", { customers: "1" }],
      ["returning", { customers: "3" }],
      [null, { customers: "0" }],
    ]);
    const filtered = await query({
      filter: { dimension: "customer.cohort", values: ["2026-02"] },
      metrics: ["customers", "keyed_orders"],
    });
    expect(filtered.rows[0]?.values).toEqual({ customers: "1", keyed_orders: "2" });
  });

  it("counts customers once per product, from the product lines they bought", async () => {
    const { rows } = await query({ groupBy: "product.title" });
    expect(rows.map((r) => [r.dimensions?.["product.title"], r.values])).toEqual([
      ["Boot", { customers: "2" }],
      ["Sock", { customers: "3" }],
    ]);
  });

  it("reads a blank value as (not set) for customers, as for orders", async () => {
    const { rows } = await query({ metrics: ["customers", "orders"], groupBy: "order.utm_source" });
    expect(rows.map((r) => [r.dimensions?.["order.utm_source"], r.values])).toEqual([
      [null, { customers: "3", orders: "6" }],
    ]);
  });

  it("counts each period on its own, overlapping periods included", async () => {
    const { rows } = await query({
      metrics: ["customers", "returning_customers"],
      periods: [
        { from: "2026-03-02", to: "2026-03-05" },
        { from: "2026-03-04", to: "2026-03-09" },
      ],
    });
    expect(rows.map((r) => [r.from, r.values])).toEqual([
      ["2026-03-02", { customers: "3", returning_customers: "2" }],
      ["2026-03-04", { customers: "2", returning_customers: "2" }],
    ]);
  });

  it("keeps each brand's customers and cohorts to itself, in one workspace", async () => {
    const other = await query(
      { groupBy: "customer.cohort", from: "2026-01-20", to: "2026-01-20" },
      A,
      brand2,
    );
    expect(other.rows.map((r) => [r.dimensions?.["customer.cohort"], r.values])).toEqual([
      ["2026-01", { customers: "1" }],
    ]);
    const { rows } = await query({ groupBy: "customer.cohort", to: "2026-03-02" });
    // K2's January order in the other brand doesn't move them out of March here.
    expect(rows.map((r) => [r.dimensions?.["customer.cohort"], r.values])).toEqual([
      ["2026-02", { customers: "1" }],
      ["2026-03", { customers: "1" }],
    ]);
  });

  it("keeps each workspace's customers to itself", async () => {
    const { rows } = await query({ metrics: ["customers", "returning_customers"] }, B, brandB);
    expect(rows[0]?.values).toEqual({ customers: "1", returning_customers: "1" });
    const cohorts = await query({ groupBy: "customer.cohort" }, B, brandB);
    // Bravo's K1 first ordered in no store of Bravo's.
    expect(cohorts.rows.map((r) => [r.dimensions?.["customer.cohort"], r.values])).toEqual([
      [null, { customers: "1" }],
    ]);
  });
});
