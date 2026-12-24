// Recharge's subscription metrics (ADR 0048) through the semantic layer: new and canceled on their
// days, revenue net of refunds converted per row, active subscriptions from the snapshot alone,
// churn over the day before each period (null with no_snapshot when there's none), the
// subscription breakdowns, Recharge kept apart from store revenue, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { metricSources, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();

const subscription = (
  workspaceId: string,
  connectionId: string,
  id: string,
  created: string,
  over: Partial<typeof subscriptions.$inferInsert> = {},
): typeof subscriptions.$inferInsert => ({
  workspaceId,
  connectionId,
  subscriptionId: id,
  createdAt: new Date(`${created}T15:00:00Z`),
  reportDate: created,
  canceledAt: null,
  canceledReportDate: null,
  status: "active",
  cancellationReason: null,
  productId: "7001",
  variantId: "8001",
  intervalUnit: "month",
  intervalFrequency: 1,
  isPrepaid: false,
  price: "18",
  quantity: 1,
  currency: "USD",
  sourceTz: "America/Los_Angeles",
  reportTz: "America/New_York",
  runId: run,
  ...over,
});

const canceled = (on: string, reason: string) => ({
  canceledAt: new Date(`${on}T15:00:00Z`),
  canceledReportDate: on,
  status: "cancelled", // us-english-ignore: Recharge's own value
  cancellationReason: reason,
});

const charge = (
  workspaceId: string,
  connectionId: string,
  id: string,
  day: string,
  over: Partial<typeof subscriptionCharges.$inferInsert> = {},
): typeof subscriptionCharges.$inferInsert => ({
  workspaceId,
  connectionId,
  chargeId: id,
  processedAt: new Date(`${day}T15:00:00Z`),
  reportDate: day,
  chargeType: "recurring",
  status: "success",
  currency: "USD",
  subtotalPrice: "40",
  totalDiscounts: "0",
  totalTax: "3",
  shipping: "5",
  totalRefunds: "0",
  totalPrice: "48",
  subscriptionLines: "40",
  onetimeLines: "0",
  sourceTz: "America/Los_Angeles",
  reportTz: "America/New_York",
  runId: run,
  ...over,
});

const snapshot = (
  workspaceId: string,
  connectionId: string,
  date: string,
  productId: string,
  active: number,
  intervalFrequency = 1,
): typeof subscriptionSnapshot.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  productId,
  intervalUnit: "month",
  intervalFrequency,
  currency: "USD",
  activeSubscriptions: active,
  activeQuantity: active,
  activePrice: "0",
  sourceTz: "America/Los_Angeles",
  runId: run,
});

describe.runIf(adminUrl)("Recharge subscription metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (
    workspaceId: string,
    brandId: string,
    q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>,
  ) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        ...q,
      }),
    );
  const totals = async (q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>) =>
    (await query(A, brandA, q)).rows[0]?.values;
  const by = async (dimension: string, metrics: string[]) => {
    const result = await query(A, brandA, { metrics, groupBy: dimension });
    return {
      rows: Object.fromEntries(
        result.rows.map((r) => [String(r.dimensions?.[dimension] ?? null), r.values]),
      ),
      warnings: result.warnings,
    };
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_recharge");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query(`insert into wh.fx_rates values ('2026-03-03', 'CAD', 'USD', 0.75, 'ecb')`);
    } finally {
      await admin.end();
    }
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, connA],
      [B, "bravo", brandB, connB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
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
          id: conn,
          brandId: brand,
          provider: "recharge",
          externalAccountId: `9000${slug.length}`,
          name: slug,
        });
        for (const t of [
          "wh.subscriptions",
          "wh.subscription_charges",
          "wh.subscription_snapshot",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(subscriptionProducts).values([
        {
          workspaceId: A,
          connectionId: connA,
          productId: "7001",
          variantId: "8001",
          title: "Demo Coffee",
          variantTitle: "Whole bean",
        },
        {
          workspaceId: A,
          connectionId: connA,
          productId: "7001",
          variantId: "8002",
          title: "Demo Coffee",
          variantTitle: "Ground",
        },
        {
          workspaceId: A,
          connectionId: connA,
          productId: "7002",
          variantId: "8003",
          title: "Demo Tea",
          variantTitle: "Loose leaf",
        },
      ]);
      await tx.insert(subscriptions).values([
        subscription(A, connA, "1", "2026-03-02"),
        subscription(A, connA, "2", "2026-03-03", {
          variantId: "8002",
          intervalUnit: "week",
          intervalFrequency: 2,
          ...canceled("2026-03-05", "Too much coffee"),
        }),
        // Created before the period and canceled in it: a cancellation of this period only.
        subscription(A, connA, "3", "2026-02-20", {
          productId: "7002",
          variantId: "8003",
          intervalFrequency: 3,
          isPrepaid: true,
          ...canceled("2026-03-06", "Moving"),
        }),
        subscription(A, connA, "4", "2026-03-04", {
          productId: "7002",
          variantId: "8003",
          intervalFrequency: 3,
          isPrepaid: true,
        }),
      ]);
      await tx.insert(subscriptionCharges).values([
        charge(A, connA, "11", "2026-03-02"),
        // In Canadian dollars, converted on its own day: (100 - 20) × 0.75.
        charge(A, connA, "12", "2026-03-03", {
          chargeType: "checkout",
          status: "partially_refunded",
          currency: "CAD",
          subtotalPrice: "100",
          totalRefunds: "20",
        }),
        charge(A, connA, "13", "2026-03-04", {
          status: "refunded",
          subtotalPrice: "30",
          totalRefunds: "30",
        }),
      ]);
      // The day before the period, then the last two days of it.
      await tx
        .insert(subscriptionSnapshot)
        .values([
          snapshot(A, connA, "2026-03-01", "7001", 10),
          snapshot(A, connA, "2026-03-01", "7002", 5, 3),
          snapshot(A, connA, "2026-03-07", "7001", 11),
          snapshot(A, connA, "2026-03-07", "7002", 5, 3),
          snapshot(A, connA, "2026-03-08", "7001", 9),
        ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(subscriptions).values(subscription(B, connB, "9", "2026-03-02"));
      await tx
        .insert(subscriptionCharges)
        .values(charge(B, connB, "99", "2026-03-02", { subtotalPrice: "999" }));
      await tx.insert(subscriptionSnapshot).values(snapshot(B, connB, "2026-03-01", "7001", 99));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts new and canceled subscriptions on their own days, and charges' revenue net of refunds", async () => {
    expect(
      await totals({
        metrics: [
          "subscriptions_new@recharge",
          "subscriptions_canceled@recharge",
          "subscription_charges@recharge",
          "subscription_revenue@recharge",
          "subscription_refunds@recharge",
        ],
      }),
    ).toEqual({
      "subscriptions_new@recharge": "3",
      "subscriptions_canceled@recharge": "2",
      "subscription_charges@recharge": "3",
      "subscription_revenue@recharge": "100",
      "subscription_refunds@recharge": "45",
    });
  });

  it("reads active subscriptions from the snapshot alone: each group's latest day, added up", async () => {
    // 9 for the coffee group (the 8th) and 5 for the tea group (the 7th).
    expect(await totals({ metrics: ["subscriptions_active@recharge"] })).toEqual({
      "subscriptions_active@recharge": "14",
    });
    // Nothing read before the store was connected: no data, never a count from the records.
    expect(
      await totals({
        metrics: ["subscriptions_active@recharge"],
        from: "2026-02-20",
        to: "2026-02-28",
      }),
    ).toEqual({ "subscriptions_active@recharge": null });
  });

  it("divides cancellations by the active count the day before the period", async () => {
    const result = await query(A, brandA, { metrics: ["subscription_churn_rate@recharge"] });
    // 2 canceled over 15 active on the 1st.
    expect(result.rows[0]?.values["subscription_churn_rate@recharge"]).toMatch(/^13\.33333/);
    expect(result.warnings.filter((w) => w.code === "no_snapshot")).toEqual([]);
  });

  it("answers no churn, with no_snapshot, for a period whose day before has no count", async () => {
    const result = await query(A, brandA, {
      metrics: ["subscription_churn_rate@recharge"],
      granularity: "day",
    });
    const byDay = Object.fromEntries(
      result.rows.map((r) => [r.from, r.values["subscription_churn_rate@recharge"]]),
    );
    // The 5th had a cancellation, but no count was taken on the 4th: no value, never a guess.
    expect(byDay["2026-03-05"]).toBeNull();
    expect(result.warnings).toContainEqual({
      code: "no_snapshot",
      metric: "subscription_churn_rate@recharge",
      input: "subscriptions_active_before",
      date: "2026-03-02",
    });
  });

  it("splits by product, interval, prepaid and cancellation reason, and charges by type", async () => {
    const product = await by("subscription.product", [
      "subscriptions_new@recharge",
      "subscription_churn_rate@recharge",
    ]);
    expect(product.rows).toEqual({
      "Demo Coffee": {
        "subscriptions_new@recharge": "2",
        "subscription_churn_rate@recharge": "10",
      },
      "Demo Tea": {
        "subscriptions_new@recharge": "1",
        "subscription_churn_rate@recharge": "20",
      },
    });
    const interval = await by("subscription.interval", ["subscriptions_new@recharge"]);
    expect(interval.rows).toEqual({
      "1 month": { "subscriptions_new@recharge": "1" },
      "2 weeks": { "subscriptions_new@recharge": "1" },
      "3 months": { "subscriptions_new@recharge": "1" },
    });
    const variant = await by("subscription.variant", ["subscriptions_canceled@recharge"]);
    expect(variant.rows).toMatchObject({
      Ground: { "subscriptions_canceled@recharge": "1" },
      "Loose leaf": { "subscriptions_canceled@recharge": "1" },
    });
    const reason = await by("subscription.cancellation_reason", [
      "subscriptions_canceled@recharge",
    ]);
    expect(reason.rows).toMatchObject({
      Moving: { "subscriptions_canceled@recharge": "1" },
      "Too much coffee": { "subscriptions_canceled@recharge": "1" },
    });
    const type = await by("subscription.charge_type", ["subscription_revenue@recharge"]);
    expect(type.rows).toEqual({
      checkout: { "subscription_revenue@recharge": "60" },
      recurring: { "subscription_revenue@recharge": "40" },
    });
  });

  it("answers a breakdown a table lacks with null and not_by_dimension, never a total", async () => {
    const prepaid = await by("subscription.is_prepaid", [
      "subscriptions_new@recharge",
      "subscriptions_active@recharge",
    ]);
    expect(prepaid.rows.prepaid?.["subscriptions_new@recharge"]).toBe("1");
    expect(prepaid.rows["not prepaid"]?.["subscriptions_new@recharge"]).toBe("2");
    expect(
      Object.values(prepaid.rows).every((v) => v["subscriptions_active@recharge"] === null),
    ).toBe(true);
    expect(prepaid.warnings).toContainEqual(
      expect.objectContaining({
        code: "not_by_dimension",
        metric: "subscriptions_active@recharge",
        dimension: "subscription.is_prepaid",
      }),
    );
  });

  it("keeps Recharge its own source: never store revenue or orders", () => {
    expect(metricSources("subscription_revenue")).toEqual(["recharge"]);
    // Skio binds the subscription metrics as its own source too (ADR 0057), never its charges.
    expect(metricSources("subscription_churn_rate")).toEqual(["recharge", "skio"]);
    for (const key of ["revenue", "orders", "gross_sales", "discounts", "returns"]) {
      expect(metricSources(key), key).not.toContain("recharge");
    }
  });

  it("reads only the workspace's own subscriptions", async () => {
    expect(
      (
        await query(B, brandB, {
          metrics: ["subscriptions_new@recharge", "subscription_revenue@recharge"],
        })
      ).rows[0]?.values,
    ).toEqual({ "subscriptions_new@recharge": "1", "subscription_revenue@recharge": "999" });
    await expect(query(B, brandA, { metrics: ["subscriptions_new@recharge"] })).rejects.toThrow();
  });
});
