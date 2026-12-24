// The Yotpo connector (ADR 0047): a store's published product and site (store) reviews, counted
// by the day each was created in the brand's zone, by subject, star rating and product. Reviews are
// counted, not kept: the review objects are dropped in memory once counted, so no reviewer, email,
// order, text or review id lands anywhere, raw included. Yotpo is its own source: its counts are
// never added to another review app's.
//
// Yotpo can filter reviews by creation and update date, but lists no deletions, and a review that
// goes unpublished drops out of the list rather than show as changed, so every day is re-read: a
// full pass lists every published review once a day and restates every day it reaches, and a quick
// window between passes reads the last two weeks by creation date. One listing serves every window
// and both streams of a run.

import {
  AccessDeniedError,
  addDays,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
  daysBetween,
  type AccountInfo,
  type ConnectorContext,
  type DateString,
  type DateWindow,
  type ReadRequest,
  MAX_WINDOW_DAYS,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  credentialsSchema,
  listReviews,
  storeIdSchema,
  yotpoGet,
  type CallContext,
  type Credentials,
} from "./client.ts";
import {
  countReview,
  dayRows,
  emptyListing,
  productRows,
  tally,
  type Listing,
  type ReviewDayRow,
  type ReviewProductDayRow,
} from "./rows.ts";

export {
  API_BASE,
  credentialsSchema,
  PACING,
  SITE_REVIEWS_SKU,
  type Credentials,
} from "./client.ts";
export { countReview, shopifyProductId } from "./rows.ts";

export const configSchema = z.object({
  /** The store, by its Yotpo store ID (app key): the login's own. */
  storeId: storeIdSchema,
});
export type Config = z.infer<typeof configSchema>;

type Ctx = ConnectorContext<Config, Credentials>;

/** A fresh call context: its access token is fetched on the first call and held for the rest. */
const call = (ctx: Pick<Ctx, "credentials" | "http" | "signal">): CallContext => ({
  credentials: ctx.credentials,
  http: ctx.http,
  signal: ctx.signal,
  token: null,
});

/** Days the quick window re-reads between full passes (ADR 0047). */
export const QUICK_WINDOW_DAYS = 14;

// One listing per connection serves every window and both streams of a run, kept 15 minutes.
// `from` is the first creation day the listing reached, or null for every review. Keyed by
// connection, never by the secret.
const LISTING_TTL_MS = 15 * 60_000;
const listings = new Map<
  string,
  { at: number; from: DateString | null; zone: string; listing: Listing }
>();

/** Forgets the listings kept between windows: for tests. */
export function resetListingCache(): void {
  listings.clear();
}

/**
 * Every published review the window needs, counted. A window no longer than the quick window
 * lists reviews created from the day before it (`since_date`, a day's margin for zones); any other
 * lists them all. Only native reviews are asked for: a syndicated copy is another store's review.
 */
async function listingFor(
  ctx: Ctx,
  window: DateWindow,
): Promise<{ listing: Listing; from: DateString | null }> {
  const quick = daysBetween(window.from, window.to) < QUICK_WINDOW_DAYS;
  const from = quick ? addDays(window.from, -1) : null;
  const held = listings.get(ctx.connectionId);
  if (
    held &&
    Date.now() - held.at < LISTING_TTL_MS &&
    held.zone === ctx.accountTimeZone &&
    (held.from === null || (from !== null && held.from <= from))
  ) {
    return { listing: held.listing, from: held.from };
  }
  const filters: Record<string, string> = { source: "native" };
  if (from !== null) filters.since_date = from;
  const listing = emptyListing();
  let listed = 0;
  for await (const raw of listReviews(call(ctx), filters)) {
    listed += 1;
    const counted = countReview(raw, ctx.accountTimeZone);
    if (counted) tally(listing, counted);
  }
  ctx.log("yotpo reviews listed", { listed, full: from === null });
  listings.set(ctx.connectionId, { at: Date.now(), from, zone: ctx.accountTimeZone, listing });
  return { listing, from };
}

/**
 * The earliest published review's day: from a full listing, or, for a quick one, the earliest the
 * last full pass found (kept as the stream's cursor), whichever is earlier.
 */
function earliestOf(
  listing: Listing,
  from: DateString | null,
  req: ReadRequest,
): DateString | null {
  if (from === null) return listing.earliest;
  const kept = req.state?.cursor ?? null;
  const known = kept !== null && /^\d{4}-\d{2}-\d{2}$/.test(kept) ? kept : null;
  if (known === null) return listing.earliest;
  if (listing.earliest === null) return known;
  return known < listing.earliest ? known : listing.earliest;
}

async function readDays(ctx: Ctx, req: ReadRequest) {
  const { listing, from } = await listingFor(ctx, req.window);
  const earliest = earliestOf(listing, from, req);
  return { rows: dayRows(listing, req.window, earliest), cursor: earliest };
}

async function readProducts(ctx: Ctx, req: ReadRequest) {
  const { listing, from } = await listingFor(ctx, req.window);
  return { rows: productRows(listing, req.window), cursor: earliestOf(listing, from, req) };
}

/** The store the login reaches: the Reviews API names it only by its store ID. */
function storeInfo(storeId: string): AccountInfo {
  return {
    id: storeId,
    name: `Yotpo store ${storeId.slice(0, 8)}`,
    // The connection takes the brand's reporting zone (ADR 0047), and reviews carry no currency.
    timeZone: null,
    currency: null,
  };
}

/** Lists one review: proves the store ID and secret work and the account has API access. */
async function probe(ctx: Pick<Ctx, "credentials" | "http" | "signal">): Promise<void> {
  const body = await yotpoGet(call(ctx), "/reviews", { count: "1", page: "1" }, "a review");
  if (
    !z
      .object({ reviews: z.array(z.unknown()) })
      .loose()
      .safeParse(body).success
  ) {
    throw new PermanentError("Yotpo answered the reviews in an unknown shape");
  }
}

// A full pass every day restates the whole history, 20 years (ADR 0047): the API lists no
// deletions, so listing everything again is the only way to see a review leave.
const RESTATEMENT_DAYS = MAX_WINDOW_DAYS;
const BACKFILL_DAYS = MAX_WINDOW_DAYS;
const MEASURES = ["reviews", "ratingSum", "verifiedReviews"];
const counts = {
  rating: z.number().int().min(1).max(5),
  reviews: z.number().int().nonnegative(),
  ratingSum: z.number().int().nonnegative(),
  verifiedReviews: z.number().int().nonnegative(),
};

export const connector = defineConnector<Config, Credentials>({
  id: "yotpo",
  name: "Yotpo",
  sdkVersion: 1,
  api: {
    version: "v1",
    sunsetsOn: null,
    docsUrl: "https://docs.yotpo.com/from/ugc/reference/retrieve-all-reviews",
  },
  configSchema,
  credentialsSchema,
  // Yotpo allows 5,000 a minute per app key; the client paces itself to five a second.
  rateLimit: { concurrency: 1, requestsPerMinute: 300 },
  streams: [
    defineStream<Config, Credentials, ReviewDayRow>({
      name: "reviews_daily",
      grain: "day",
      timeZone: "account",
      readsConfig: ["storeId"],
      measures: MEASURES,
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      quickWindowDays: QUICK_WINDOW_DAYS,
      fullWindowEveryHours: 24,
      rowSchema: z.object({
        date: z.iso.date(),
        subject: z.enum(["product", "store"]),
        ...counts,
      }),
      key: ["subject", "rating"],
      read: readDays,
    }),
    defineStream<Config, Credentials, ReviewProductDayRow>({
      name: "review_products_daily",
      grain: "day",
      timeZone: "account",
      cutOf: "reviews_daily",
      readsConfig: ["storeId"],
      measures: MEASURES,
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      quickWindowDays: QUICK_WINDOW_DAYS,
      fullWindowEveryHours: 24,
      rowSchema: z.object({
        date: z.iso.date(),
        productId: z.string().regex(/^[0-9]{1,30}$/),
        ...counts,
        productTitle: z.null(),
        productHandle: z.null(),
      }),
      key: ["productId", "rating"],
      read: readProducts,
    }),
  ],

  // A store ID and secret reach exactly one store.
  async listAccounts(ctx): Promise<AccountInfo[]> {
    await probe(ctx);
    return [storeInfo(ctx.credentials.storeId)];
  },

  async check(ctx) {
    if (ctx.config.storeId !== ctx.credentials.storeId) {
      return {
        ok: false,
        reason: "these Yotpo credentials are for another store than the connection's",
      };
    }
    try {
      await probe(ctx);
      return { ok: true };
    } catch (error) {
      if (
        error instanceof PermanentError ||
        error instanceof ReauthRequiredError ||
        error instanceof AccessDeniedError
      ) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },
});
