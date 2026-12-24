// Product review metrics (ADR 0047, binding ADR 0022's review metrics) through the semantic layer:
// Okendo, Judge.me and Yotpo are three sources, never added together; new reviews and their rating are the
// period's; the running totals (`cumulative`) count every day up to a period's last, so they never
// add up across periods, and before the first review they're no data; ratings are ratios of sums;
// review.rating, review.subject and review.product split them, the last from the product re-cut,
// named from wh.review_products; tenant isolation. Ids and names are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aggregate, getMetric, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const okendo = randomUUID();
const judgeMe = randomUUID();
const yotpo = randomUUID();
const connB = randomUUID();
const run = randomUUID();

const day = (
  workspaceId: string,
  connectionId: string,
  date: string,
  rating: number,
  reviews: number,
  over: Partial<typeof reviewDaily.$inferInsert> = {},
): typeof reviewDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  subject: "product",
  rating,
  reviews,
  ratingSum: reviews * rating,
  verifiedReviews: 0,
  sourceTz: "UTC",
  runId: run,
  ...over,
});
const product = (
  date: string,
  productId: string,
  rating: number,
  reviews: number,
): typeof reviewProductDaily.$inferInsert => ({
  workspaceId: A,
  connectionId: okendo,
  date,
  productId,
  rating,
  reviews,
  ratingSum: reviews * rating,
  verifiedReviews: 0,
  sourceTz: "UTC",
  runId: run,
});

describe.runIf(adminUrl)("review metrics", () => {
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
        from: "2026-10-01",
        to: "2026-10-31",
        granularity: "month",
        now: new Date("2026-12-20T12:00:00Z"),
        ...q,
      }),
    );
  const values = async (q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>) =>
    (await query(A, brandA, q)).rows.map((r) => ({ from: r.from, to: r.to, ...r.values }));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_reviews");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand] of [
      [A, "alpha", brandA],
      [B, "bravo", brandB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const t of ["wh.review_daily", "wh.review_product_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-08-01', '2026-12-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values([
        {
          workspaceId: A,
          id: okendo,
          brandId: brandA,
          provider: "okendo",
          externalAccountId: "00000000-0000-4000-a000-000000000001",
          name: "Okendo store",
        },
        {
          workspaceId: A,
          id: judgeMe,
          brandId: brandA,
          provider: "judge-me",
          externalAccountId: "alpha.myshopify.com",
          name: "Alpha",
        },
        {
          workspaceId: A,
          id: yotpo,
          brandId: brandA,
          provider: "yotpo",
          externalAccountId: "DemoYotpoStoreKey",
          name: "Yotpo store DemoYotp",
        },
      ]);
      await tx.insert(reviewDaily).values([
        // Okendo: the first reviews on September 15, then two in October, a quiet day between.
        day(A, okendo, "2026-09-15", 5, 1, { verifiedReviews: 1 }),
        day(A, okendo, "2026-09-15", 3, 1),
        day(A, okendo, "2026-10-05", 4, 1, { verifiedReviews: 1 }),
        day(A, okendo, "2026-10-10", 5, 0),
        day(A, okendo, "2026-10-20", 1, 1),
        // Judge.me, the same brand: a product review and two store reviews.
        day(A, judgeMe, "2026-10-05", 5, 1, { verifiedReviews: 1 }),
        day(A, judgeMe, "2026-10-05", 4, 2, { subject: "store" }),
        // Yotpo, the same brand again: two product reviews and a site review.
        day(A, yotpo, "2026-10-12", 5, 2, { verifiedReviews: 2 }),
        day(A, yotpo, "2026-10-12", 3, 1, { subject: "store" }),
      ]);
      await tx
        .insert(reviewProductDaily)
        .values([
          product("2026-09-15", "7000000001", 5, 1),
          product("2026-09-15", "7000000002", 3, 1),
          product("2026-10-05", "7000000001", 4, 1),
          product("2026-10-20", "7000000002", 1, 1),
        ]);
      // Yotpo's reviews name no product, so its product rows land with no title.
      await tx.insert(reviewProductDaily).values({
        ...product("2026-10-12", "7000000009", 5, 2),
        connectionId: yotpo,
        verifiedReviews: 2,
      });
      await tx.insert(reviewProducts).values({
        workspaceId: A,
        connectionId: yotpo,
        productId: "7000000009",
        title: null,
      });
      // One product named by its latest review; the other never was.
      await tx.insert(reviewProducts).values({
        workspaceId: A,
        connectionId: okendo,
        productId: "7000000001",
        title: "Wool socks",
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: B,
        id: connB,
        brandId: brandB,
        provider: "okendo",
        externalAccountId: "00000000-0000-4000-a000-000000000002",
        name: "Bravo store",
      });
      await tx.insert(reviewDaily).values(day(B, connB, "2026-10-05", 2, 50));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts a month's new reviews and their rating, and the running totals to its last day", async () => {
    expect(
      await values({
        metrics: [
          "new_reviews@okendo",
          "new_review_rating@okendo",
          "reviews_total@okendo",
          "review_rating@okendo",
          "new_verified_reviews@okendo",
        ],
        from: "2026-09-01",
        to: "2026-10-31",
      }),
    ).toEqual([
      {
        from: "2026-09-01",
        to: "2026-09-30",
        "new_reviews@okendo": "2",
        "new_review_rating@okendo": "4",
        "reviews_total@okendo": "2",
        "review_rating@okendo": "4",
        "new_verified_reviews@okendo": "1",
      },
      {
        from: "2026-10-01",
        to: "2026-10-31",
        "new_reviews@okendo": "2",
        // (4 + 1) / 2, never an average of daily ratings.
        "new_review_rating@okendo": "2.5",
        // Every review since the first: 2 in September and 2 in October.
        "reviews_total@okendo": "4",
        // (5 + 3 + 4 + 1) / 4.
        "review_rating@okendo": "3.25",
        "new_verified_reviews@okendo": "1",
      },
    ]);
  });

  it("never adds up a running total across periods: a two-month total is the total to its end", async () => {
    expect(
      await values({
        metrics: ["new_reviews@okendo", "reviews_total@okendo"],
        from: "2026-09-01",
        to: "2026-10-31",
        granularity: "total",
      }),
    ).toEqual([
      {
        from: "2026-09-01",
        to: "2026-10-31",
        "new_reviews@okendo": "4",
        "reviews_total@okendo": "4",
      },
    ]);
  });

  it("has no running total before the first review, and carries it over quiet days", async () => {
    expect(
      await values({
        metrics: ["reviews_total@okendo"],
        from: "2026-09-14",
        to: "2026-09-16",
        granularity: "day",
      }),
    ).toEqual([
      { from: "2026-09-14", to: "2026-09-14", "reviews_total@okendo": null },
      { from: "2026-09-15", to: "2026-09-15", "reviews_total@okendo": "2" },
      { from: "2026-09-16", to: "2026-09-16", "reviews_total@okendo": "2" },
    ]);
    expect(
      await values({ metrics: ["reviews_total@okendo"], from: "2026-08-01", to: "2026-08-31" }),
    ).toEqual([{ from: "2026-08-01", to: "2026-08-31", "reviews_total@okendo": null }]);
  });

  it("keeps Okendo and Judge.me apart, and counts Judge.me's store reviews by default", async () => {
    expect(await values({ metrics: ["new_reviews@okendo", "new_reviews@judge-me"] })).toEqual([
      {
        from: "2026-10-01",
        to: "2026-10-31",
        "new_reviews@okendo": "2",
        "new_reviews@judge-me": "3",
      },
    ]);
    const bySubject = await query(A, brandA, {
      metrics: ["new_reviews@judge-me", "new_review_rating@judge-me"],
      groupBy: "review.subject",
    });
    expect(
      Object.fromEntries(bySubject.rows.map((r) => [r.dimensions?.["review.subject"], r.values])),
    ).toEqual({
      product: { "new_reviews@judge-me": "1", "new_review_rating@judge-me": "5" },
      store: { "new_reviews@judge-me": "2", "new_review_rating@judge-me": "4" },
    });
  });

  it("keeps Yotpo its own source, with its site reviews as store reviews and products by id", async () => {
    expect(
      await values({
        metrics: ["new_reviews@okendo", "new_reviews@judge-me", "new_reviews@yotpo"],
      }),
    ).toEqual([
      {
        from: "2026-10-01",
        to: "2026-10-31",
        "new_reviews@okendo": "2",
        "new_reviews@judge-me": "3",
        "new_reviews@yotpo": "3",
      },
    ]);
    const bySubject = await query(A, brandA, {
      metrics: ["new_reviews@yotpo", "new_verified_reviews@yotpo"],
      groupBy: "review.subject",
    });
    expect(
      Object.fromEntries(bySubject.rows.map((r) => [r.dimensions?.["review.subject"], r.values])),
    ).toEqual({
      product: { "new_reviews@yotpo": "2", "new_verified_reviews@yotpo": "2" },
      store: { "new_reviews@yotpo": "1", "new_verified_reviews@yotpo": "0" },
    });
    const byProduct = await query(A, brandA, {
      metrics: ["new_reviews@yotpo"],
      groupBy: "review.product",
    });
    expect(
      Object.fromEntries(
        byProduct.rows.map((r) => [
          r.dimensions?.["review.product"],
          r.values["new_reviews@yotpo"],
        ]),
      ),
    ).toEqual({ "7000000009": "2" });
    expect(byProduct.warnings).toContainEqual(
      expect.objectContaining({
        code: "not_by_dimension",
        metric: "new_reviews@yotpo",
        left_out: { dimension: "review.subject", value: "store" },
      }),
    );
  });

  it("splits by star rating for the star mix", async () => {
    const byRating = await query(A, brandA, {
      metrics: ["new_reviews@okendo"],
      groupBy: "review.rating",
    });
    expect(
      Object.fromEntries(
        byRating.rows.map((r) => [r.dimensions?.["review.rating"], r.values["new_reviews@okendo"]]),
      ),
    ).toMatchObject({ "1": "1", "4": "1", "5": "0" });
  });

  it("splits by product from the re-cut, named by the latest review, or by its id", async () => {
    const byProduct = await query(A, brandA, {
      metrics: ["new_reviews@okendo", "review_rating@okendo"],
      groupBy: "review.product",
    });
    expect(
      Object.fromEntries(byProduct.rows.map((r) => [r.dimensions?.["review.product"], r.values])),
    ).toEqual({
      // A product's lifetime rating: all its stars over all its reviews.
      "Wool socks": { "new_reviews@okendo": "1", "review_rating@okendo": "4.5" },
      "7000000002": { "new_reviews@okendo": "1", "review_rating@okendo": "2" },
    });
  });

  it("says a breakdown by product leaves out Judge.me's store reviews, unless a filter does", async () => {
    const storeLeftOut = {
      code: "not_by_dimension",
      metric: "new_reviews@judge-me",
      input: expect.any(String),
      dimension: "review.product",
      left_out: { dimension: "review.subject", value: "store" },
    };
    const byProduct = await query(A, brandA, {
      metrics: ["new_reviews@judge-me"],
      groupBy: "review.product",
    });
    expect(byProduct.warnings).toContainEqual(storeLeftOut);
    // The store's two reviews aren't folded into any product.
    expect(byProduct.rows.some((r) => r.values["new_reviews@judge-me"] === "2")).toBe(false);
    const productsOnly = await query(A, brandA, {
      metrics: ["new_reviews@judge-me"],
      groupBy: "review.product",
      filter: { dimension: "review.subject", values: ["product"] },
    });
    expect(productsOnly.warnings).not.toContainEqual(storeLeftOut);
    // Okendo has no store reviews in range, so nothing is left out.
    const okendo = await query(A, brandA, {
      metrics: ["new_reviews@okendo"],
      groupBy: "review.product",
    });
    expect(okendo.warnings.filter((w) => w.code === "not_by_dimension")).toEqual([]);
  });

  it("shows a workspace only its own reviews", async () => {
    const other = await query(B, brandB, { metrics: ["new_reviews@okendo"] });
    expect(other.rows[0]?.values["new_reviews@okendo"]).toBe("50");
    const own = await query(A, brandB, { metrics: ["new_reviews@okendo"] }).then(
      (r) => r.rows.map((x) => x.values["new_reviews@okendo"]),
      () => ["refused"],
    );
    expect(own.includes("50")).toBe(false);
  });

  it("defines the running totals as cumulative inputs and the ratings as ratios of them", () => {
    expect(getMetric("reviews_total")).toMatchObject({
      aggregation: "cumulative",
      additive: false,
    });
    expect(getMetric("review_rating")).toMatchObject({
      aggregation: "ratio",
      numerator: "rating_sum_total",
      denominator: "rated_reviews_total",
    });
    // A caller passes a running total once, on the period's last day.
    expect(
      aggregate("reviews_total", [{ date: "2026-10-31", values: { reviews_total: "4" } }]),
    ).toBe("4");
  });
});
