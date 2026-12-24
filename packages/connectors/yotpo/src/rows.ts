// Yotpo's reviews counted into day rows (ADR 0047): a published review counts on the day it was
// created in the connection's zone (the brand's), by subject (product or store), by rating, and by
// product. Every day from the earliest published review to the window's end gets a row for both
// subjects and every rating, 0 when none came in; the product re-cut has only the product-days
// with a review. Nothing about a reviewer, and no review id, text or order, leaves this file: the
// review objects are dropped once counted.

import {
  addDays,
  dayIn,
  isInstant,
  PermanentError,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { SITE_REVIEWS_SKU } from "./client.ts";

export const RATINGS = [1, 2, 3, 4, 5] as const;
/** Yotpo lists product and site (store) reviews together. */
export const SUBJECTS = ["product", "store"] as const;
export type Subject = (typeof SUBJECTS)[number];

/** reviews_daily: a day's published reviews of one subject and rating. */
export interface ReviewDayRow {
  date: DateString;
  subject: Subject;
  rating: number;
  reviews: number;
  ratingSum: number;
  verifiedReviews: number;
  [key: string]: unknown;
}

/**
 * review_products_daily: a product's published reviews of one rating on one day. Yotpo's reviews
 * don't carry the product's name: the title is read from Yotpo's products list, null where Yotpo
 * has none. The handle is always null.
 */
export interface ReviewProductDayRow {
  date: DateString;
  productId: string;
  rating: number;
  reviews: number;
  ratingSum: number;
  verifiedReviews: number;
  productTitle: string | null;
  productHandle: null;
  [key: string]: unknown;
}

/** The fields a review is counted by, read one by one; everything else is ignored. */
const review = z
  .object({
    score: z.number().int().min(1).max(5),
    created_at: z.string(),
    sku: z.union([z.string(), z.number().int().nonnegative()]).nullish(),
    deleted: z.boolean().nullish(),
    archived: z.boolean().nullish(),
    source: z.string().nullish(),
    reviewer_type: z.string().nullish(),
  })
  .loose();

/** A review that counts, as a count needs it. */
export interface Counted {
  day: DateString;
  subject: Subject;
  rating: number;
  verified: boolean;
  /** The Shopify product id; null for a store review or a product Yotpo doesn't key by one. */
  productId: string | null;
}

/**
 * Yotpo's `sku` (the store's own product id, its "domain key") as the Shopify product id: digits
 * only. Null for anything else, such as a store that keys products by SKU.
 */
export function shopifyProductId(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const id = String(raw).trim();
  return id.length > 0 && id.length <= 30 && /^[0-9]+$/.test(id) ? id : null;
}

/**
 * One listed review, counted or not (ADR 0047): published only (never `deleted`, which Yotpo sets
 * on pending, rejected and escalated reviews, nor `archived`), and never a copy syndicated from
 * another store. A review with the `yotpo_site_reviews` sku is a store review. A product review
 * whose sku isn't a Shopify product id counts in the totals but not by product. A review Yotpo
 * lists in a shape Backcast can't read fails the run rather than be skipped, so a count is never
 * quietly short.
 */
export function countReview(raw: unknown, zone: string): Counted | null {
  const parsed = review.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Yotpo listed a review Backcast can't read");
  const r = parsed.data;
  if (r.deleted === true || r.archived === true || r.source === "syndicated") return null;
  if (!isInstant(r.created_at)) {
    // A time without its zone isn't guessed at: the day would be wrong.
    throw new PermanentError("Yotpo listed a review without a time zone on its creation time");
  }
  const store = r.sku === SITE_REVIEWS_SKU;
  return {
    day: dayIn(r.created_at, zone),
    subject: store ? "store" : "product",
    rating: r.score,
    verified: r.reviewer_type === "verified_buyer",
    productId: store ? null : shopifyProductId(r.sku),
  };
}

type Tally = { reviews: number; verified: number };

/**
 * One listing's counts: by day, subject and rating, by day, product and rating, and the earliest
 * day; with the product names read for it so far (null where Yotpo gave none), kept with the
 * listing so every window of a run asks for each product once.
 */
export interface Listing {
  earliest: DateString | null;
  days: Map<DateString, Map<string, Map<number, Tally>>>;
  products: Map<DateString, Map<string, Map<number, Tally>>>;
  titles: Map<string, string | null>;
}

export function emptyListing(): Listing {
  return { earliest: null, days: new Map(), products: new Map(), titles: new Map() };
}

function add<K>(map: Map<K, Map<number, Tally>>, key: K, rating: number, verified: boolean): void {
  const byRating = map.get(key) ?? new Map<number, Tally>();
  map.set(key, byRating);
  const t = byRating.get(rating) ?? { reviews: 0, verified: 0 };
  t.reviews += 1;
  if (verified) t.verified += 1;
  byRating.set(rating, t);
}

/** Adds a counted review to a listing. */
export function tally(listing: Listing, c: Counted): void {
  if (listing.earliest === null || c.day < listing.earliest) listing.earliest = c.day;
  const subjects = listing.days.get(c.day) ?? new Map<string, Map<number, Tally>>();
  listing.days.set(c.day, subjects);
  add(subjects, c.subject, c.rating, c.verified);
  if (c.productId === null) return;
  const products = listing.products.get(c.day) ?? new Map<string, Map<number, Tally>>();
  listing.products.set(c.day, products);
  add(products, c.productId, c.rating, c.verified);
}

/**
 * The window's day rows: both subjects and every rating on every day from the earliest published
 * review (or the window's first day, if later) to the window's last, 0 where none came in. Days
 * before the earliest review have none: no data.
 */
export function dayRows(listing: Listing, window: DateWindow, earliest: DateString | null) {
  const rows: ReviewDayRow[] = [];
  if (earliest === null) return rows;
  let day = earliest > window.from ? earliest : window.from;
  for (; day <= window.to; day = addDays(day, 1)) {
    const subjects = listing.days.get(day);
    for (const subject of SUBJECTS) {
      for (const rating of RATINGS) {
        const t = subjects?.get(subject)?.get(rating) ?? { reviews: 0, verified: 0 };
        rows.push({
          date: day,
          subject,
          rating,
          reviews: t.reviews,
          ratingSum: t.reviews * rating,
          verifiedReviews: t.verified,
        });
      }
    }
  }
  return rows;
}

/** The product ids with a review in the window. */
export function productIdsIn(listing: Listing, window: DateWindow): string[] {
  const ids = new Set<string>();
  for (const [day, products] of listing.products) {
    if (day < window.from || day > window.to) continue;
    for (const productId of products.keys()) ids.add(productId);
  }
  return [...ids].sort();
}

/** The window's product rows: only product-days with a review, each with its name if read. */
export function productRows(listing: Listing, window: DateWindow): ReviewProductDayRow[] {
  const rows: ReviewProductDayRow[] = [];
  for (const [day, products] of listing.products) {
    if (day < window.from || day > window.to) continue;
    for (const [productId, byRating] of products) {
      for (const [rating, t] of byRating) {
        rows.push({
          date: day,
          productId,
          rating,
          reviews: t.reviews,
          ratingSum: t.reviews * rating,
          verifiedReviews: t.verified,
          productTitle: listing.titles.get(productId) ?? null,
          productHandle: null,
        });
      }
    }
  }
  return rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId) || a.rating - b.rating,
  );
}
