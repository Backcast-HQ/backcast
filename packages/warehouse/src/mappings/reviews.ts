// Review apps stream into the review tables (ADR 0047): Okendo, Judge.me and Yotpo, each its own
// source. Each lands day rows, never review records: the published reviews created each day in
// the brand's zone, by subject and star rating (`reviews_daily`, zeros written), and the same
// product reviews by product (`review_products_daily`, a re-cut, only product-days with one), with
// each product's title from its latest review. Nothing about a reviewer is in the rows. A rating
// sum is always `reviews * rating`. Product titles are data, never instructions.
import { reviewDaily, reviewProductDaily, reviewProducts } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();
const rating = z.int().min(1).max(5);
/** A Shopify product id, as the connectors write it: digits only. */
const productId = z.string().regex(/^[0-9]{1,30}$/);

const sums = <T extends { reviews: number; ratingSum: number; rating: number }>(row: T) =>
  row.ratingSum === row.reviews * row.rating;
const verifiedFits = (row: { reviews: number; verifiedReviews: number | null }) =>
  row.verifiedReviews === null || row.verifiedReviews <= row.reviews;

/** reviews_daily: a day's published reviews of one subject and rating, keyed [subject, rating]. */
export const reviewDay = z
  .object({
    date: z.iso.date(),
    subject: z.enum(["product", "store"]),
    rating,
    reviews: count,
    ratingSum: count,
    /** The platform's own verified definition; null where it doesn't say. */
    verifiedReviews: count.nullable(),
  })
  .refine(sums, "ratingSum isn't reviews times rating")
  .refine(verifiedFits, "more verified reviews than reviews");
export type ReviewDay = z.infer<typeof reviewDay>;

/** review_products_daily: a product's published reviews of one rating, keyed [productId, rating]. */
export const reviewProductDay = z
  .object({
    date: z.iso.date(),
    productId,
    rating,
    reviews: z.int().positive(),
    ratingSum: count,
    verifiedReviews: count.nullable(),
    /** From the product's latest review. */
    productTitle: z.string().max(500).nullable(),
    /** Judge.me only. */
    productHandle: z.string().max(500).nullable(),
  })
  .refine(sums, "ratingSum isn't reviews times rating")
  .refine(verifiedFits, "more verified reviews than reviews");
export type ReviewProductDay = z.infer<typeof reviewProductDay>;

function dailyMapping<P extends "okendo" | "judge-me" | "yotpo">(provider: P) {
  return defineWhMapping({
    provider,
    stream: "reviews_daily",
    table: reviewDaily,
    payload: reviewDay,
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        date: row.date,
        subject: row.subject,
        rating: row.rating,
        reviews: row.reviews,
        ratingSum: row.ratingSum,
        verifiedReviews: row.verifiedReviews,
        sourceTz: ctx.sourceTz,
        runId: ctx.runId,
      },
    ],
  });
}

function productMapping<P extends "okendo" | "judge-me" | "yotpo">(provider: P) {
  return defineWhMapping({
    provider,
    stream: "review_products_daily",
    table: reviewProductDaily,
    payload: reviewProductDay,
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        date: row.date,
        productId: row.productId,
        rating: row.rating,
        reviews: row.reviews,
        ratingSum: row.ratingSum,
        verifiedReviews: row.verifiedReviews,
        sourceTz: ctx.sourceTz,
        runId: ctx.runId,
      },
    ],
    dimension: {
      table: reviewProducts,
      key: [reviewProducts.workspaceId, reviewProducts.connectionId, reviewProducts.productId],
      map: (row, ctx) => [
        {
          workspaceId: ctx.workspaceId,
          connectionId: ctx.connectionId,
          productId: row.productId,
          title: row.productTitle,
          handle: row.productHandle,
        },
      ],
    },
  });
}

export const okendoReviewsDaily = dailyMapping("okendo");
export const okendoReviewProductsDaily = productMapping("okendo");
export const judgeMeReviewsDaily = dailyMapping("judge-me");
export const judgeMeReviewProductsDaily = productMapping("judge-me");
export const yotpoReviewsDaily = dailyMapping("yotpo");
export const yotpoReviewProductsDaily = productMapping("yotpo");
