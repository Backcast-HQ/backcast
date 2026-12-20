// The Judge.me connector (ADR 0047): a shop's published product and store reviews, counted by the
// day each was created in the brand's zone, by subject, star rating and product. Reviews are
// counted, not kept: the review objects are dropped in memory once counted, so no reviewer, email,
// IP address, text or review id lands anywhere, raw included. Judge.me is its own source: its
// counts are never added to another review app's.
//
// Judge.me lists reviews with no date filter, no documented order and no deletions list, so every
// pass lists every review: once a day, restating every day it reaches. One listing serves every
// window and both streams of a run.

import {
  AccessDeniedError,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
  type AccountInfo,
  type ConnectorContext,
  type ReadRequest,
  MAX_WINDOW_DAYS,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  credentialsSchema,
  judgeMeGet,
  listReviews,
  shopDomainSchema,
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
  isShopDomain,
  normalizeShopDomain,
  PACING,
  type Credentials,
} from "./client.ts";
export { countReview, shopifyProductId } from "./rows.ts";

export const configSchema = z.object({
  /** The shop, by its domain: the login's own. */
  shopDomain: shopDomainSchema,
});
export type Config = z.infer<typeof configSchema>;

type Ctx = ConnectorContext<Config, Credentials>;

const call = (ctx: Pick<Ctx, "credentials" | "http" | "signal">): CallContext => ({
  credentials: ctx.credentials,
  http: ctx.http,
  signal: ctx.signal,
});

// One listing per connection serves every window and both streams of a run, kept 15 minutes.
// Keyed by connection, never by the token.
const LISTING_TTL_MS = 15 * 60_000;
const listings = new Map<string, { at: number; zone: string; listing: Listing }>();

/** Forgets the listings kept between windows: for tests. */
export function resetListingCache(): void {
  listings.clear();
}

/** Every published review the shop has, counted. */
async function listing(ctx: Ctx): Promise<Listing> {
  const held = listings.get(ctx.connectionId);
  if (held && Date.now() - held.at < LISTING_TTL_MS && held.zone === ctx.accountTimeZone) {
    return held.listing;
  }
  const counted = emptyListing();
  let listed = 0;
  for await (const raw of listReviews(call(ctx))) {
    listed += 1;
    const c = countReview(raw, ctx.accountTimeZone);
    if (c) tally(counted, c);
  }
  ctx.log("judge.me reviews listed", { listed });
  listings.set(ctx.connectionId, { at: Date.now(), zone: ctx.accountTimeZone, listing: counted });
  return counted;
}

async function readDays(ctx: Ctx, req: ReadRequest) {
  const l = await listing(ctx);
  return { rows: dayRows(l, req.window, l.earliest), cursor: l.earliest };
}

async function readProducts(ctx: Ctx, req: ReadRequest) {
  const l = await listing(ctx);
  return { rows: productRows(l, req.window), cursor: l.earliest };
}

const shopInfo = z
  .object({
    shop: z.object({ name: z.string().nullish(), domain: z.string().nullish() }).loose().optional(),
  })
  .loose();

/**
 * The shop the token reaches, from `/shops/info`: only its name and domain are kept. The owner's
 * name, email and phone in the same answer are never read.
 */
async function readShop(ctx: Pick<Ctx, "credentials" | "http" | "signal">): Promise<AccountInfo> {
  const parsed = shopInfo.safeParse(await judgeMeGet(call(ctx), "/shops/info", {}, "the shop"));
  if (!parsed.success) throw new PermanentError("Judge.me answered the shop in an unknown shape");
  const domain = ctx.credentials.shopDomain;
  const name = parsed.data.shop?.name?.trim().slice(0, 200) || domain;
  return {
    id: domain,
    name,
    // The connection takes the brand's reporting zone (ADR 0047), and reviews carry no currency.
    timeZone: null,
    currency: null,
  };
}

// A full pass every day restates the whole history, 20 years (ADR 0047): the API lists no edits
// or deletions, so listing everything again is the only way to see them.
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
  id: "judge-me",
  name: "Judge.me",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://judge.me/api/docs" },
  configSchema,
  credentialsSchema,
  // No documented limit: the client sends one call a second and backs off on 429 (ADR 0047).
  rateLimit: { concurrency: 1, requestsPerMinute: 60 },
  streams: [
    defineStream<Config, Credentials, ReviewDayRow>({
      name: "reviews_daily",
      grain: "day",
      timeZone: "account",
      readsConfig: ["shopDomain"],
      measures: MEASURES,
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      // Judge.me's list order isn't documented, so there's no quick window: one full pass a day.
      everyHours: 24,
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
      readsConfig: ["shopDomain"],
      measures: MEASURES,
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      everyHours: 24,
      rowSchema: z.object({
        date: z.iso.date(),
        productId: z.string().regex(/^[0-9]{1,30}$/),
        ...counts,
        productTitle: z.string().nullable(),
        productHandle: z.string().nullable(),
      }),
      key: ["productId", "rating"],
      read: readProducts,
    }),
  ],

  // A private token reaches exactly one shop.
  async listAccounts(ctx): Promise<AccountInfo[]> {
    return [await readShop(ctx)];
  },

  async check(ctx) {
    if (ctx.config.shopDomain !== ctx.credentials.shopDomain) {
      return { ok: false, reason: "this Judge.me token is for another shop than the connection's" };
    }
    try {
      await readShop(ctx);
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
