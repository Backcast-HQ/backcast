// wh.subscription* of migration 0106 (ADR 0048): tenant isolation, the checks on each table, and
// that every row goes with its connection.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const subscription = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof subscriptions.$inferInsert> = {},
): typeof subscriptions.$inferInsert => ({
  workspaceId,
  connectionId,
  subscriptionId: "9001",
  createdAt: new Date("2026-11-05T15:00:00Z"),
  reportDate: "2026-11-05",
  canceledAt: new Date("2026-11-20T15:00:00Z"),
  canceledReportDate: "2026-11-20",
  status: "cancelled", // us-english-ignore: Recharge's own value
  cancellationReason: "Too much product",
  productId: "7001",
  variantId: "8001",
  intervalUnit: "month",
  intervalFrequency: 1,
  isPrepaid: false,
  price: "123456789012.345678",
  quantity: 2,
  currency: "USD",
  sourceTz: "America/Los_Angeles",
  reportTz: "America/New_York",
  runId: randomUUID(),
  ...over,
});

const charge = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof subscriptionCharges.$inferInsert> = {},
): typeof subscriptionCharges.$inferInsert => ({
  workspaceId,
  connectionId,
  chargeId: "5001",
  processedAt: new Date("2026-11-06T15:00:00Z"),
  reportDate: "2026-11-06",
  chargeType: "recurring",
  status: "partially_refunded",
  currency: "USD",
  subtotalPrice: "40.00",
  totalDiscounts: "4.00",
  totalTax: "3.20",
  shipping: "5.00",
  totalRefunds: "10.00",
  totalPrice: "44.20",
  subscriptionLines: "36.00",
  onetimeLines: "0",
  sourceTz: "America/Los_Angeles",
  reportTz: "America/New_York",
  runId: randomUUID(),
  ...over,
});

const snapshot = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof subscriptionSnapshot.$inferInsert> = {},
): typeof subscriptionSnapshot.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-11-07",
  productId: "7001",
  intervalUnit: "month",
  intervalFrequency: 1,
  currency: "USD",
  activeSubscriptions: 12,
  activeQuantity: 15,
  activePrice: "300.00",
  sourceTz: "America/Los_Angeles",
  runId: randomUUID(),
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

const TABLES = [subscriptions, subscriptionProducts, subscriptionCharges, subscriptionSnapshot];
const NAMES = [
  "subscriptions",
  "subscription_products",
  "subscription_charges",
  "subscription_snapshot",
];

describe.runIf(adminUrl)("wh subscriptions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_subscriptions");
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
          provider: "recharge",
          externalAccountId: `3000${slug.length}`,
          name: slug,
        });
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        for (const t of [
          "wh.subscriptions",
          "wh.subscription_charges",
          "wh.subscription_snapshot",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-11-01', '2026-11-30')`,
          );
        }
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(subscriptions).values(subscription(ws, c));
        await tx.insert(subscriptionCharges).values(charge(ws, c));
        await tx.insert(subscriptionSnapshot).values(snapshot(ws, c));
        await tx.insert(subscriptionProducts).values({
          workspaceId: ws,
          connectionId: c,
          productId: "7001",
          variantId: "8001",
          title: "Demo Coffee",
          variantTitle: "Whole bean",
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of TABLES) {
      const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(table));
      expect(rows.map((r) => r.workspaceId)).toEqual([A]);
    }
    for (const t of NAMES) {
      expect((await raw.query(`select * from wh.${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace, and into another workspace's connection", async () => {
    type Tx = Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0];
    for (const write of [
      (tx: Tx) =>
        tx.insert(subscriptions).values(subscription(B, connB, { subscriptionId: "9002" })),
      (tx: Tx) => tx.insert(subscriptionCharges).values(charge(B, connB, { chargeId: "5002" })),
      (tx: Tx) => tx.insert(subscriptionSnapshot).values(snapshot(B, connB, { productId: "7002" })),
    ]) {
      expect((await asA(write))?.code).toBe("42501");
    }
    expect(
      (
        await asA((tx) =>
          tx.insert(subscriptions).values(subscription(A, connB, { subscriptionId: "9003" })),
        )
      )?.code,
    ).toBe("23503");
  });

  it("keeps amounts exact, and an active subscription with no cancellation", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(subscriptions));
    expect(row?.price).toBe("123456789012.345678");
    await asA((tx) =>
      tx.insert(subscriptions).values(
        subscription(A, connA, {
          subscriptionId: "9010",
          canceledAt: null,
          canceledReportDate: null,
          status: "active",
          cancellationReason: null,
          productId: "",
          variantId: "",
        }),
      ),
    );
    const [active] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(subscriptions).where(eq(subscriptions.subscriptionId, "9010")),
    );
    expect(active).toMatchObject({ status: "active", canceledReportDate: null, productId: "" });
    // Skio's paused subscriptions (ADR 0057, migration 0115): neither active nor canceled.
    await asA((tx) =>
      tx.insert(subscriptions).values(
        subscription(A, connA, {
          subscriptionId: "9011",
          canceledAt: null,
          canceledReportDate: null,
          status: "paused",
          cancellationReason: null,
        }),
      ),
    );
    const [paused] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(subscriptions).where(eq(subscriptions.subscriptionId, "9011")),
    );
    expect(paused).toMatchObject({ status: "paused", canceledAt: null });
  });

  it("rejects a cancellation with no day, and values outside each table's checks", async () => {
    for (const over of [
      { canceledReportDate: null },
      { canceledAt: null },
      { status: "skipped" },
      { cancellationReason: "" },
      { cancellationReason: "x".repeat(201) },
      { intervalUnit: "year" },
      { intervalFrequency: 0 },
      { price: "-1" },
      { quantity: -1 },
      { currency: "usd" },
      { subscriptionId: "abc" },
      { reportTz: "Mars/Olympus" },
    ]) {
      expect(
        (
          await asA((tx) =>
            tx
              .insert(subscriptions)
              .values(subscription(A, connA, { subscriptionId: "9020", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    for (const over of [
      { status: "queued" },
      { chargeType: "onetime" },
      { totalRefunds: "-0.01" },
      { chargeId: "ch_1" },
    ]) {
      expect(
        (
          await asA((tx) =>
            tx.insert(subscriptionCharges).values(charge(A, connA, { chargeId: "5020", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    expect(
      (
        await asA((tx) =>
          tx
            .insert(subscriptionSnapshot)
            .values(snapshot(A, connA, { productId: "7020", activeSubscriptions: 0 })),
        )
      )?.code,
    ).toBe("23514");
  });

  it("goes with its connection", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, connB)),
    );
    for (const table of TABLES) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
  });
});
