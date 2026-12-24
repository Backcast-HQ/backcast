// The review app mappings (ADR 0047): Okendo, Judge.me and Yotpo land the same day rows into the same
// tables, each under its own connection; a day row keeps its zeros, the product re-cut only days
// with a review and each product's title in wh.review_products; a rating sum that isn't reviews
// times rating is refused; a restated window replaces what it held. Ids and titles are made up.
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
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };

const day = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  subject: "product",
  rating: 5,
  reviews: 2,
  ratingSum: 10,
  verifiedReviews: 1,
  ...over,
});
const productDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  productId: "7000000001",
  rating: 5,
  reviews: 2,
  ratingSum: 10,
  verifiedReviews: 1,
  productTitle: "Wool socks",
  productHandle: null,
  ...over,
});

describe("review mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands Okendo's, Judge.me's and Yotpo's day rows alike, in the connection's zone", () => {
    for (const mapping of [
      mappings.okendoReviewsDaily,
      mappings.judgeMeReviewsDaily,
      mappings.yotpoReviewsDaily,
    ]) {
      const [row] = mapping.map(mappings.reviewDay.parse(day()), ctx);
      expect(row).toEqual({
        workspaceId: "ws",
        connectionId: "conn",
        date: "2026-01-10",
        subject: "product",
        rating: 5,
        reviews: 2,
        ratingSum: 10,
        verifiedReviews: 1,
        sourceTz: "America/Denver",
        runId: "run",
      });
    }
  });

  it("lands a product's day and its title and handle in the dimension", () => {
    const parsed = mappings.reviewProductDay.parse(productDay({ productHandle: "wool-socks" }));
    const [row] = mappings.judgeMeReviewProductsDaily.map(parsed, ctx);
    expect(row).toMatchObject({ productId: "7000000001", rating: 5, reviews: 2, ratingSum: 10 });
    expect(mappings.judgeMeReviewProductsDaily.dimension?.map(parsed, ctx)).toEqual([
      expect.objectContaining({
        productId: "7000000001",
        title: "Wool socks",
        handle: "wool-socks",
      }),
    ]);
  });

  it("lands a Yotpo product's day with its title from Yotpo's catalog and no handle", () => {
    const parsed = mappings.reviewProductDay.parse(productDay());
    expect(mappings.yotpoReviewProductsDaily.map(parsed, ctx)).toEqual([
      expect.objectContaining({ productId: "7000000001", rating: 5, reviews: 2 }),
    ]);
    expect(mappings.yotpoReviewProductsDaily.dimension?.map(parsed, ctx)).toEqual([
      expect.objectContaining({ productId: "7000000001", title: "Wool socks", handle: null }),
    ]);
  });

  it("lands a Yotpo product its catalog doesn't name with a null title", () => {
    const parsed = mappings.reviewProductDay.parse(productDay({ productTitle: null }));
    expect(mappings.yotpoReviewProductsDaily.dimension?.map(parsed, ctx)).toEqual([
      expect.objectContaining({ productId: "7000000001", title: null, handle: null }),
    ]);
  });

  it("refuses rows that drifted from the stream's shape", () => {
    for (const bad of [
      day({ rating: 0, ratingSum: 0 }),
      day({ rating: 6, ratingSum: 12 }),
      day({ subject: "location" }),
      day({ ratingSum: 9 }),
      day({ verifiedReviews: 3 }),
      day({ reviews: -1, ratingSum: -5 }),
    ]) {
      expect(mappings.reviewDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [
      productDay({ reviews: 0, ratingSum: 0 }),
      productDay({ productId: "shopify-7000000001" }),
      productDay({ ratingSum: 8 }),
    ]) {
      expect(mappings.reviewProductDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("review mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    stream: string,
    key: string[],
    rows: object[],
    w: { from: string; to: string },
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("okendo", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_review_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "okendo",
        externalAccountId: "00000000-0000-4000-8000-000000000001",
        name: "Demo store",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads day rows with their zeros, and a restated window replaces them", async () => {
    expect(
      await landAndLoad(
        "reviews_daily",
        ["subject", "rating"],
        [
          day({ date: "2026-01-09", rating: 4, reviews: 0, ratingSum: 0, verifiedReviews: 0 }),
          day({ date: "2026-01-09" }),
          day(),
        ],
        { from: "2026-01-09", to: "2026-01-10" },
      ),
    ).toBe(3);
    // A review unpublished since leaves its day at the next pass.
    await landAndLoad(
      "reviews_daily",
      ["subject", "rating"],
      [day({ reviews: 1, ratingSum: 5, verifiedReviews: 0 })],
      { from: "2026-01-10", to: "2026-01-10" },
    );
    const rows = await select((tx) =>
      tx
        .select({
          date: reviewDaily.date,
          rating: reviewDaily.rating,
          reviews: reviewDaily.reviews,
          sum: reviewDaily.ratingSum,
        })
        .from(reviewDaily)
        .orderBy(asc(reviewDaily.date), asc(reviewDaily.rating)),
    );
    expect(rows).toEqual([
      { date: "2026-01-09", rating: 4, reviews: 0, sum: 0 },
      { date: "2026-01-09", rating: 5, reviews: 2, sum: 10 },
      { date: "2026-01-10", rating: 5, reviews: 1, sum: 5 },
    ]);
  });

  it("loads product days and each product's title", async () => {
    await landAndLoad(
      "review_products_daily",
      ["productId", "rating"],
      [
        productDay(),
        productDay({ productId: "7000000002", rating: 3, reviews: 1, ratingSum: 3 }),
        productDay({ date: "2026-01-11", productTitle: "Wool socks", verifiedReviews: null }),
      ],
      { from: "2026-01-01", to: "2026-01-31" },
    );
    const days = await select((tx) =>
      tx
        .select({ date: reviewProductDaily.date, product: reviewProductDaily.productId })
        .from(reviewProductDaily)
        .orderBy(asc(reviewProductDaily.date), asc(reviewProductDaily.productId)),
    );
    expect(days).toEqual([
      { date: "2026-01-10", product: "7000000001" },
      { date: "2026-01-10", product: "7000000002" },
      { date: "2026-01-11", product: "7000000001" },
    ]);
    const names = await select((tx) =>
      tx
        .select({ id: reviewProducts.productId, title: reviewProducts.title })
        .from(reviewProducts)
        .orderBy(asc(reviewProducts.productId)),
    );
    expect(names).toEqual([
      { id: "7000000001", title: "Wool socks" },
      { id: "7000000002", title: "Wool socks" },
    ]);
  });
});
