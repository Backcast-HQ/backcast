// Okendo's reviews counted into day rows (ADR 0047): a published review counts on the day it was
// created in the connection's zone (the brand's), by rating, and by product. Every day from the
// earliest published review to the window's end gets a row for every rating, 0 when none came in;
// the product re-cut has only the product-days with a review. Nothing about a reviewer, and no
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

/** reviews_daily: a day's published reviews of one rating. Okendo lists product reviews only. */
export interface ReviewDayRow {
  date: DateString;
  subject: "product";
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
  productHandle: null;
  [key: string]: unknown;
}

/** The fields a review is counted by, read one by one; everything else is ignored. */
const review = z
  .object({
    rating: z.number().int().min(1).max(5),
    status: z.string().optional(),
    dateCreated: z.string(),
    productId: z.string().nullish(),
    productName: z.string().nullish(),
    source: z.string().nullish(),
    syndicatedFromSubscriberId: z.string().nullish(),
    reviewer: z.object({ isVerified: z.boolean().nullish() }).loose().nullish(),
  })
  .loose();

/** A review that counts, as a count needs it. */
export interface Counted {
  day: DateString;
  /** When it was created, to keep each product's latest title. */
  at: number;
  rating: number;
  verified: boolean;
  /** The Shopify product id, or null for a product Okendo doesn't name as Shopify's. */
  productId: string | null;
  productTitle: string | null;
}

/** Okendo's `shopify-<id>` product id as the Shopify id; null for any other platform's. */
export function shopifyProductId(raw: string | null | undefined): string | null {
  if (!raw?.startsWith("shopify-")) return null;
  const id = raw.slice("shopify-".length);
  return id.length > 0 && id.length <= 30 && /^[0-9]+$/.test(id) ? id : null;
}

/**
 * One listed review, counted or not (ADR 0047): approved only, never a copy syndicated from
 * another store, and never an admin's test capture. A review Okendo lists in a shape Backcast
 * can't read fails the run rather than be skipped, so a count is never quietly short.
 */
export function countReview(raw: unknown, zone: string): Counted | null {
  const parsed = review.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Okendo listed a review Backcast can't read");
  const r = parsed.data;
  if (r.status !== undefined && r.status !== "approved") return null;
  if (r.syndicatedFromSubscriberId) return null;
  if (r.source === "admin-test-capture") return null;
  if (!isInstant(r.dateCreated)) {
    // A time without its zone isn't guessed at: the day would be wrong.
    throw new PermanentError("Okendo listed a review without a time zone on its creation time");
  }
  return {
    day: dayIn(r.dateCreated, zone),
    at: Date.parse(r.dateCreated),
    rating: r.rating,
    verified: r.reviewer?.isVerified === true,
    productId: shopifyProductId(r.productId),
    productTitle: r.productName?.trim().slice(0, 500) || null,
  };
}

type Tally = { reviews: number; verified: number };

/** One listing's counts: by day and rating, by day, product and rating, and the earliest day. */
export interface Listing {
  earliest: DateString | null;
  days: Map<DateString, Map<number, Tally>>;
  products: Map<DateString, Map<string, Map<number, Tally>>>;
  titles: Map<string, { at: number; title: string | null }>;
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
  add(listing.days, c.day, c.rating, c.verified);
  if (c.productId === null) return;
  const products = listing.products.get(c.day) ?? new Map<string, Map<number, Tally>>();
  listing.products.set(c.day, products);
  add(products, c.productId, c.rating, c.verified);
  const seen = listing.titles.get(c.productId);
  if (!seen || c.at >= seen.at)
    listing.titles.set(c.productId, { at: c.at, title: c.productTitle });
}

/**
 * The window's day rows: every rating on every day from the earliest published review (or the
 * window's first day, if later) to the window's last, 0 where none came in. Days before the
 * earliest review have none: no data.
 */
export function dayRows(listing: Listing, window: DateWindow, earliest: DateString | null) {
  const rows: ReviewDayRow[] = [];
  if (earliest === null) return rows;
  let day = earliest > window.from ? earliest : window.from;
  for (; day <= window.to; day = addDays(day, 1)) {
    const byRating = listing.days.get(day);
    for (const rating of RATINGS) {
      const t = byRating?.get(rating) ?? { reviews: 0, verified: 0 };
      rows.push({
        date: day,
        subject: "product",
        rating,
        reviews: t.reviews,
        ratingSum: t.reviews * rating,
        verifiedReviews: t.verified,
      });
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
