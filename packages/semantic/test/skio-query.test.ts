// Skio's subscription metrics (ADR 0057) through the semantic layer: Skio is its own source beside
// Recharge, never added to it; a paused subscription is neither active nor canceled; active comes
// from the snapshot alone; churn and the subscription breakdowns work as Recharge's; Skio has no
// charge metrics; and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  metricSources,
  querySourcedMetrics,
  sourcedKeyProblem,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const skioA = randomUUID();
const rechargeA = randomUUID();
const skioB = randomUUID();
const run = randomUUID();

const line = (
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
  productId: "2001",
  variantId: "4001",
  intervalUnit: "month",
  intervalFrequency: 1,
  isPrepaid: false,
  price: "29.99",
  quantity: 1,
  currency: "USD",
  sourceTz: "America/Chicago",
  reportTz: "America/New_York",
  runId: run,
  ...over,
});

const canceled = (on: string, reason: string | null) => ({
  canceledAt: new Date(`${on}T15:00:00Z`),
  canceledReportDate: on,
  status: "cancelled", // us-english-ignore: the column's own value
  cancellationReason: reason,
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
  sourceTz: "America/Chicago",
  runId: run,
});

describe.runIf(adminUrl)("Skio subscription metrics", () => {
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

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_skio");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [skioA, "skio", "5a1e0000-0000-4000-8000-000000000001"],
          [rechargeA, "recharge", "90001"],
        ],
      ],
      [B, "bravo", brandB, [[skioB, "skio", "5a1e0000-0000-4000-8000-000000000002"]]],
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
        for (const [id, provider, external] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: external,
            name: `${slug} ${provider}`,
          });
        }
        for (const t of ["wh.subscriptions", "wh.subscription_snapshot"]) {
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
          connectionId: skioA,
          productId: "2001",
          variantId: "4001",
          title: "Morning Blend Coffee",
          variantTitle: "12 oz",
        },
        {
          workspaceId: A,
          connectionId: skioA,
          productId: "2005",
          variantId: "4005",
          title: "Filters",
          variantTitle: "Default Title",
        },
      ]);
      await tx.insert(subscriptions).values([
        // Two lines of one Skio subscription: two product subscriptions.
        line(A, skioA, "310001", "2026-03-02"),
        line(A, skioA, "310002", "2026-03-02", {
          productId: "2005",
          variantId: "4005",
          intervalUnit: "week",
          intervalFrequency: 4,
        }),
        // A yearly plan, stored as 12 months, and paused: neither active nor canceled.
        line(A, skioA, "310004", "2026-03-03", {
          status: "paused",
          intervalFrequency: 12,
          isPrepaid: true,
        }),
        line(A, skioA, "310003", "2026-02-10", canceled("2026-03-05", "I have too much product")),
        // A line removed from a live subscription: canceled, with no reason.
        line(A, skioA, "310005", "2026-02-11", {
          productId: "2005",
          variantId: "4005",
          ...canceled("2026-03-06", null),
        }),
        // Recharge's own subscription, never added to Skio's.
        line(A, rechargeA, "70001", "2026-03-02", { productId: "7001", variantId: "8001" }),
      ]);
      await tx
        .insert(subscriptionSnapshot)
        .values([
          snapshot(A, skioA, "2026-03-01", "2001", 8),
          snapshot(A, skioA, "2026-03-01", "2005", 2),
          snapshot(A, skioA, "2026-03-08", "2001", 9),
          snapshot(A, skioA, "2026-03-08", "2005", 1),
          snapshot(A, rechargeA, "2026-03-08", "7001", 50),
        ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(subscriptions).values(line(B, skioB, "310009", "2026-03-02"));
      await tx.insert(subscriptionSnapshot).values(snapshot(B, skioB, "2026-03-08", "2001", 77));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts Skio's product subscriptions as its own source, never with Recharge's", async () => {
    expect(
      await totals({
        metrics: [
          "subscriptions_new@skio",
          "subscriptions_canceled@skio",
          "subscriptions_active@skio",
          "subscriptions_new@recharge",
          "subscriptions_active@recharge",
        ],
      }),
    ).toEqual({
      // Both lines and the paused one were created in the period.
      "subscriptions_new@skio": "3",
      // The canceled subscription and the removed line; the pause is no cancellation.
      "subscriptions_canceled@skio": "2",
      "subscriptions_active@skio": "10",
      "subscriptions_new@recharge": "1",
      "subscriptions_active@recharge": "50",
    });
  });

  it("divides Skio's cancellations by its own active count the day before", async () => {
    const result = await query(A, brandA, { metrics: ["subscription_churn_rate@skio"] });
    // 2 canceled over 10 active on the 1st.
    expect(result.rows[0]?.values["subscription_churn_rate@skio"]).toBe("20");
  });

  it("splits by product, interval, prepaid and cancellation reason", async () => {
    const by = async (dimension: string, metric: string) =>
      Object.fromEntries(
        (await query(A, brandA, { metrics: [metric], groupBy: dimension })).rows.map((r) => [
          String(r.dimensions?.[dimension] ?? null),
          r.values[metric],
        ]),
      );
    expect(await by("subscription.product", "subscriptions_new@skio")).toEqual({
      "Morning Blend Coffee": "2",
      Filters: "1",
    });
    expect(await by("subscription.interval", "subscriptions_new@skio")).toEqual({
      "1 month": "1",
      "4 weeks": "1",
      "12 months": "1",
    });
    expect(await by("subscription.is_prepaid", "subscriptions_new@skio")).toEqual({
      prepaid: "1",
      "not prepaid": "2",
    });
    expect(await by("subscription.cancellation_reason", "subscriptions_canceled@skio")).toEqual({
      "I have too much product": "1",
      null: "1",
    });
  });

  it("has no charge metrics: Skio gives no refunds or payment status", () => {
    expect(metricSources("subscriptions_new")).toEqual(["recharge", "skio"]);
    expect(metricSources("subscription_churn_rate")).toEqual(["recharge", "skio"]);
    for (const key of ["subscription_charges", "subscription_revenue", "subscription_refunds"]) {
      expect(metricSources(key), key).toEqual(["recharge"]);
      expect(sourcedKeyProblem(`${key}@skio`), key).toMatch(/has no source skio/);
    }
    for (const key of ["revenue", "orders", "gross_sales"]) {
      expect(metricSources(key), key).not.toContain("skio");
    }
  });

  it("reads only the workspace's own subscriptions", async () => {
    expect(
      (
        await query(B, brandB, {
          metrics: ["subscriptions_new@skio", "subscriptions_active@skio"],
        })
      ).rows[0]?.values,
    ).toEqual({ "subscriptions_new@skio": "1", "subscriptions_active@skio": "77" });
    await expect(query(B, brandA, { metrics: ["subscriptions_new@skio"] })).rejects.toThrow();
  });
});
