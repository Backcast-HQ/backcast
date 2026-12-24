// Calls to Yotpo's Reviews API: https://docs.yotpo.com/from/ugc/reference/retrieve-all-reviews. A
// login is a store's ID (its app key) and API secret. The secret buys an access token from
// `POST /core/v3/stores/{store_id}/access_tokens`, sent in the `X-Yotpo-Token` header on every
// other call. Product names come from the Core API's products list with the same token. Neither
// the secret, the token nor a URL is ever logged.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.yotpo.com";
/** The most `GET /v1/apps/{store_id}/reviews` returns in one page, as Yotpo recommends. */
export const PAGE_SIZE = 100;
/** What Yotpo writes in `sku` for a review of the store itself rather than a product. */
export const SITE_REVIEWS_SKU = "yotpo_site_reviews";

/** A store ID (app key) as Yotpo shows it: letters and digits, nothing that could leave the path. */
const storeId = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, "isn't a Yotpo store ID");

export const credentialsSchema = z.object({
  /** The store ID, also called the app key, from Yotpo's store settings. Not a secret. */
  storeId,
  /** The store's API secret, from the same settings; only account admins can see it. */
  secret: z.string().trim().min(1).max(500),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export { storeId as storeIdSchema };

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
  /** The access token for this run, fetched once and held here; never logged or kept. */
  token?: string | null;
}

/**
 * Yotpo's Reviews API allows 5,000 requests a minute per app key, and its Core API (the token and
 * the products list) five a second per store. One pace for both, five a second per store, keeps
 * every call within the stricter limit, and a 429 is waited out. Tests set the interval to 0.
 */
export const PACING = {
  intervalMs: 200,
  /** A 429 waits at least this long before the same call is sent again. */
  retryAfter429Ms: 2000,
};
/** 429s in a row for one call before the run gives up and the runner retries it later. */
const MAX_429_RETRIES = 5;

// When each store may next send, by its store ID (not a secret).
const nextSendAt = new Map<string, number>();

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function pace(ctx: CallContext): Promise<void> {
  if (PACING.intervalMs <= 0) return;
  const key = ctx.credentials.storeId;
  const now = Date.now();
  const at = Math.max(now, nextSendAt.get(key) ?? 0);
  nextSendAt.set(key, at + PACING.intervalMs);
  await sleep(at - now, ctx.signal);
}

const errorBody = z
  .object({
    message: z.string().optional(),
    status: z.object({ message: z.string().optional() }).loose().optional(),
  })
  .loose();

/** A short reason from Yotpo's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) detail = parsed.data.message ?? parsed.data.status?.message ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return `Yotpo ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function yotpoError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A store ID and secret Yotpo doesn't accept, or a secret rotated since: only new ones mend it.
  if (status === 401) {
    return new ReauthRequiredError(
      `${summary}. Copy the store ID and API secret from Yotpo's store settings and paste them again`,
    );
  }
  if (status === 403) {
    return new AccessDeniedError(
      `${summary}. The Yotpo account may not include API access, or the secret isn't an admin's`,
    );
  }
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after >= 1 ? after : 2);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

/** One call, paced, as parsed JSON on success; a 429 is waited out and sent again a few times. */
async function send(
  ctx: CallContext,
  build: () => Request,
  what: string,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: Error }> {
  for (let attempt = 0; ; attempt++) {
    await pace(ctx);
    let res: Response;
    try {
      res = await ctx.http(build());
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw new TransientError(`Yotpo ${what} failed: ${(error as Error).name}`);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return { ok: true, body: JSON.parse(text) };
      } catch {
        throw new TransientError(
          `Yotpo ${what} returned ${res.status} with a body that isn't JSON`,
        );
      }
    }
    const error = yotpoError(res.status, text, res.headers.get("retry-after"));
    if (error instanceof RateLimitedError && attempt < MAX_429_RETRIES) {
      const wait = Math.max(PACING.retryAfter429Ms, (error.retryAfterSeconds ?? 0) * 1000);
      await sleep(PACING.retryAfter429Ms > 0 ? wait : 0, ctx.signal);
      continue;
    }
    return { ok: false, status: res.status, error };
  }
}

const tokenBody = z.object({ access_token: z.string().min(1) }).loose();

/**
 * The store's access token, from its API secret. Yotpo gives the same token back while it's valid
 * and documents no expiry, so a run asks once and holds it in its call context.
 */
async function accessToken(ctx: CallContext): Promise<string> {
  if (ctx.token) return ctx.token;
  const url = `${API_BASE}/core/v3/stores/${encodeURIComponent(ctx.credentials.storeId)}/access_tokens`;
  const result = await send(
    ctx,
    () =>
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ secret: ctx.credentials.secret }),
        signal: ctx.signal,
      }),
    "access token",
  );
  if (!result.ok) throw result.error;
  const parsed = tokenBody.safeParse(result.body);
  if (!parsed.success)
    throw new PermanentError("Yotpo answered the access token in an unknown shape");
  ctx.token = parsed.data.access_token;
  return ctx.token;
}

/**
 * One authorized GET, with the run's token. On a 401 the token is fetched again and the call sent
 * once more, as Yotpo's guide asks; a second 401 needs new credentials.
 */
async function authorizedGet(ctx: CallContext, url: URL, what: string): Promise<unknown> {
  for (let renewed = false; ; renewed = true) {
    const held = ctx.token ?? null;
    const token = await accessToken(ctx);
    const result = await send(
      ctx,
      () =>
        new Request(url, {
          headers: { "X-Yotpo-Token": token, Accept: "application/json" },
          signal: ctx.signal,
        }),
      what,
    );
    if (result.ok) return result.body;
    // A held token may have gone stale (a rotated secret): ask for a fresh one, once.
    if (result.status === 401 && !renewed && held !== null) {
      ctx.token = null;
      continue;
    }
    throw result.error;
  }
}

/** One GET under `/v1/apps/{store_id}` (the Reviews API), authorized with the run's token. */
export async function yotpoGet(
  ctx: CallContext,
  path: string,
  params: Readonly<Record<string, string>>,
  what: string,
): Promise<unknown> {
  const url = new URL(`${API_BASE}/v1/apps/${encodeURIComponent(ctx.credentials.storeId)}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return authorizedGet(ctx, url, what);
}

/** The most product ids `GET /core/v3/stores/{store_id}/products` takes in `external_ids`. */
export const PRODUCT_IDS_PER_CALL = 100;

const productsBody = z
  .object({
    products: z.array(
      z
        .object({
          external_id: z.union([z.string(), z.number()]).nullish(),
          name: z.string().nullish(),
        })
        .loose(),
    ),
  })
  .loose();

/**
 * The names of these products, by the store's own product id (Yotpo's `external_id`, what a
 * review's `sku` holds), from the Core API's products list
 * (https://docs.yotpo.com/from/core/reference/retrieve-products) filtered by `external_ids`, up to
 * 100 a call, each answered whole with no next page. Only `external_id` and `name` are read. A
 * product Yotpo doesn't have, or has without a name, is left out.
 */
export async function productNames(
  ctx: CallContext,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const wanted = new Set(ids);
  const base = `${API_BASE}/core/v3/stores/${encodeURIComponent(ctx.credentials.storeId)}/products`;
  for (let i = 0; i < ids.length; i += PRODUCT_IDS_PER_CALL) {
    const url = new URL(base);
    url.searchParams.set("external_ids", ids.slice(i, i + PRODUCT_IDS_PER_CALL).join(","));
    const parsed = productsBody.safeParse(await authorizedGet(ctx, url, "the product names"));
    if (!parsed.success) {
      throw new PermanentError("Yotpo answered the products in an unknown shape");
    }
    for (const product of parsed.data.products) {
      if (product.external_id === null || product.external_id === undefined) continue;
      const id = String(product.external_id).trim();
      const name = product.name?.trim().slice(0, 500);
      if (wanted.has(id) && name) names.set(id, name);
    }
  }
  return names;
}

const page = z.object({ reviews: z.array(z.unknown()) }).loose();
const withId = z.object({ id: z.union([z.number(), z.string()]) }).loose();

/** Pages read at most: 3,000 pages is 300,000 reviews (ADR 0047, open question 7). */
export const MAX_PAGES = 3000;

/**
 * Every review `GET /reviews` lists for these filters, product and store, a page at a time by
 * `page` and `count`, until a page comes back short or empty. Yotpo documents no next-page marker
 * or order, so a page that repeats the one before (an API that ignored `page`) fails the run
 * rather than loop.
 */
export async function* listReviews(
  ctx: CallContext,
  filters: Readonly<Record<string, string>>,
): AsyncGenerator<unknown> {
  let previous: string | null = null;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const parsed = page.safeParse(
      await yotpoGet(
        ctx,
        "/reviews",
        { ...filters, page: String(n), count: String(PAGE_SIZE) },
        "the reviews",
      ),
    );
    // Anything but a list fails: read as no rows, a load could replace real ones with nothing.
    if (!parsed.success) throw new PermanentError("Yotpo answered the reviews in an unknown shape");
    const { reviews } = parsed.data;
    const first = withId.safeParse(reviews[0]);
    const marker = first.success ? String(first.data.id) : null;
    if (marker !== null && marker === previous) {
      throw new PermanentError("Yotpo repeated a page listing the reviews");
    }
    previous = marker;
    yield* reviews;
    if (reviews.length < PAGE_SIZE) return;
  }
  throw new PermanentError(
    `This store has more than ${MAX_PAGES * PAGE_SIZE} reviews, more than one daily pass can read`,
  );
}
