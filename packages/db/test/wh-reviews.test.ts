// Product review counts (migration 0111, ADR 0047): tenant isolation on all three tables, one row
// per key, a rating 1 to 5 and a subject from the fixed list, the rating sum always reviews times
// rating, verified reviews never more than reviews, restatement by delete and insert only, the
// product dimension's upsert, and the cascade when a connection goes. Ids and titles are made up.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conns = { [A]: randomUUID(), [B]: randomUUID() };
const brandOf = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const dayRow = (ws: string, over: Partial<typeof reviewDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  subject: "product" as const,
  rating: 5,
  reviews: 3,
  ratingSum: 15,
  verifiedReviews: 2,
  sourceTz: "America/Denver",
  runId: run,
  ...over,
});
const productRow = (ws: string, over: Partial<typeof reviewProductDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  productId: "7000000001",
  rating: 4,
  reviews: 2,
  ratingSum: 8,
  verifiedReviews: null,
  sourceTz: "America/Denver",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh review counts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_reviews");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandOf[ws] ?? "",
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conns[ws] ?? "",
          brandId: brandOf[ws] ?? "",
          provider: "judge-me",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
        for (const t of ["wh.review_daily", "wh.review_product_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-01-01', '2026-06-30')`,
          );
        }
        await tx.insert(reviewDaily).values(dayRow(ws));
        await tx.insert(reviewProductDaily).values(productRow(ws));
        await tx.insert(reviewProducts).values({
          workspaceId: ws,
          connectionId: conns[ws] ?? "",
          productId: "7000000001",
          title: "Wool socks",
          handle: "wool-socks",
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows in every table, and nothing with no workspace set", async () => {
    for (const table of [reviewDaily, reviewProductDaily, reviewProducts]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    for (const t of ["wh.review_daily", "wh.review_product_daily", "wh.review_products"]) {
      expect((await raw.query(`select * from ${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace or onto its connection", async () => {
    expect(
      (await asA((tx) => tx.insert(reviewDaily).values(dayRow(B, { rating: 4, ratingSum: 12 }))))
        ?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(reviewDaily)
            .values(dayRow(A, { connectionId: conns[B] ?? "", rating: 4, ratingSum: 12 })),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (await asA((tx) => tx.insert(reviewProductDaily).values(productRow(B, { rating: 3 }))))?.code,
    ).toBe("42501");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(reviewDaily)
        .where(eq(reviewDaily.connectionId, conns[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
  });

  it("keeps one row per key: a subject and rating a day, a product and rating a day", async () => {
    expect((await asA((tx) => tx.insert(reviewDaily).values(dayRow(A))))?.code).toBe("23505");
    expect((await asA((tx) => tx.insert(reviewProductDaily).values(productRow(A))))?.code).toBe(
      "23505",
    );
    // Another subject or rating is its own row, and a quiet day is a row of 0.
    expect(
      await asA((tx) =>
        tx
          .insert(reviewDaily)
          .values([
            dayRow(A, { subject: "store" }),
            dayRow(A, { rating: 1, reviews: 0, ratingSum: 0, verifiedReviews: 0 }),
          ]),
      ),
    ).toBeUndefined();
  });

  it("refuses rows the ADR doesn't allow", async () => {
    const badDays: Partial<typeof reviewDaily.$inferInsert>[] = [
      { rating: 0, ratingSum: 0 },
      { rating: 6, ratingSum: 18 },
      { subject: "location" as "product" },
      { reviews: -1, ratingSum: -5 },
      // The rating sum is always reviews times rating.
      { rating: 3, ratingSum: 10 },
      { rating: 3, ratingSum: 9, verifiedReviews: 4 },
      { rating: 3, ratingSum: 9, verifiedReviews: -1 },
      { rating: 3, ratingSum: 9, sourceTz: "Mars/Olympus" },
    ];
    for (const over of badDays) {
      expect(
        (
          await asA((tx) =>
            tx.insert(reviewDaily).values(dayRow(A, { date: "2026-03-01", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    const badProducts: Partial<typeof reviewProductDaily.$inferInsert>[] = [
      // Only product-days with a review: never a row of 0.
      { reviews: 0, ratingSum: 0 },
      { productId: "shopify-7000000001" },
      { ratingSum: 7 },
      { verifiedReviews: 3 },
    ];
    for (const over of badProducts) {
      expect(
        (
          await asA((tx) =>
            tx.insert(reviewProductDaily).values(productRow(A, { date: "2026-03-01", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const t of ["review_daily", "review_product_daily"]) {
      expect(
        (await asA((tx) => tx.execute(sql.raw(`update wh.${t} set run_id = run_id`))))?.code,
        t,
      ).toBe("42501");
    }
  });

  it("upserts a product's title and handle", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(reviewProducts)
        .values({
          workspaceId: A,
          connectionId: conns[A] ?? "",
          productId: "7000000001",
          title: "Merino wool socks",
          handle: null,
        })
        .onConflictDoUpdate({
          target: [
            reviewProducts.workspaceId,
            reviewProducts.connectionId,
            reviewProducts.productId,
          ],
          set: { title: "Merino wool socks", handle: null },
        }),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ title: reviewProducts.title, handle: reviewProducts.handle })
        .from(reviewProducts),
    );
    expect(rows).toEqual([{ title: "Merino wool socks", handle: null }]);
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, conns[B] ?? "")),
    );
    for (const table of [reviewDaily, reviewProductDaily, reviewProducts]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
    expect(await conn.tenant.withWorkspace(A, (tx) => tx.select().from(reviewDaily))).toHaveLength(
      3,
    );
  });
});
