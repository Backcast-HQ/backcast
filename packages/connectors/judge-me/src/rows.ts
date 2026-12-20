// Judge.me's reviews counted into day rows (ADR 0047): a published review counts on the day it was
// created in the connection's zone (the brand's), by subject (product or store), by rating, and by
// product. Every day from the earliest published review to the window's end gets a row for both
// subjects and every rating, 0 when none came in; the product re-cut has only the product-days
// with a review. Nothing about a reviewer, and no
// review id, text or order, leaves this file: the review objects are dropped once counted.

import {
  addDays,
  dayIn,
  isInstant,
  PermanentError,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const RATINGS = [1, 2, 3, 4, 5] as const;
/** Judge.me lists product and store reviews together (ADR 0047, open question 3). */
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

/** review_products_daily: a product's published reviews of one rating on one day. */
export interface ReviewProductDayRow {
  date: DateString;
  productId: string;
  rating: number;
  reviews: number;
  ratingSum: number;
  verifiedReviews: number;
  productTitle: string | null;
  productHandle: string | null;
  [key: string]: unknown;
}

/** The fields a review is counted by, read one by one; everything else is ignored. */
const review = z
  .object({
    rating: z.number().int().min(1).max(5),
    curated: z.string(),
    hidden: z.boolean().nullish(),
    created_at: z.string(),
    product_external_id: z.union([z.number().int().nonnegative(), z.string()]).nullish(),
    product_title: z.string().nullish(),
    product_handle: z.string().nullish(),
    verified_buyer: z.boolean().nullish(),
  })
  .loose();

/** A review that counts, as a count needs it. */
export interface Counted {
  day: DateString;
  /** When it was created, to keep each product's latest title. */
  at: number;
  subject: Subject;
  rating: number;
  verified: boolean;
  /** The Shopify product id; null for a store review. */
  productId: string | null;
  productTitle: string | null;
  productHandle: string | null;
}

/** Judge.me's `product_external_id` as the Shopify product id, digits only; null when absent. */
export function shopifyProductId(raw: number | string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const id = String(raw);
  if (id.length > 30 || !/^[0-9]+$/.test(id)) {
    throw new PermanentError("Judge.me listed a review with a product id Backcast can't read");
  }
  return id;
}

/** Trimmed to a column's length; null when empty. */
const text = (value: string | null | undefined) => value?.trim().slice(0, 500) || null;

/**
 * One listed review, counted or not (ADR 0047): published only (`curated: ok`, never hidden). A
 * review without a product is a store review. A review Judge.me lists in a shape Backcast can't
 * read fails the run rather than be skipped, so a count is never quietly short.
 */
export function countReview(raw: unknown, zone: string): Counted | null {
  const parsed = review.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Judge.me listed a review Backcast can't read");
  const r = parsed.data;
  if (r.curated !== "ok" || r.hidden === true) return null;
  if (!isInstant(r.created_at)) {
    // A time without its zone isn't guessed at: the day would be wrong.
    throw new PermanentError("Judge.me listed a review without a time zone on its creation time");
  }
  const productId = shopifyProductId(r.product_external_id);
  return {
    day: dayIn(r.created_at, zone),
    at: Date.parse(r.created_at),
    subject: productId === null ? "store" : "product",
    rating: r.rating,
    verified: r.verified_buyer === true,
    productId,
    productTitle: productId === null ? null : text(r.product_title),
    productHandle: productId === null ? null : text(r.product_handle),
  };
}

type Tally = { reviews: number; verified: number };

/** One listing's counts: by day and rating, by day, product and rating, and the earliest day. */
export interface Listing {
  earliest: DateString | null;
  days: Map<DateString, Map<string, Map<number, Tally>>>;
  products: Map<DateString, Map<string, Map<number, Tally>>>;
  titles: Map<string, { at: number; title: string | null; handle: string | null }>;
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
  const seen = listing.titles.get(c.productId);
  if (!seen || c.at >= seen.at) {
    listing.titles.set(c.productId, { at: c.at, title: c.productTitle, handle: c.productHandle });
  }
}

/**
 * The window's day rows: both subjects and every rating on every day from the earliest published review (or the
 * window's first day, if later) to the window's last, 0 where none came in. Days before the
 * earliest review have none: no data.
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

/** The window's product rows: only product-days with a review, each with its latest title. */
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
          productTitle: listing.titles.get(productId)?.title ?? null,
          productHandle: listing.titles.get(productId)?.handle ?? null,
        });
      }
    }
  }
  return rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId) || a.rating - b.rating,
  );
}
