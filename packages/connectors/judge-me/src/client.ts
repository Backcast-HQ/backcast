// Calls to Judge.me's REST API, v1: https://judge.me/api/docs. A login is a shop's private API
// token, sent in the `X-Api-Token` header with the shop's domain as the `shop_domain` parameter on
// every call. Neither the token nor a URL is ever logged.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.judge.me/api/v1";
/** The most `GET /reviews` returns in one page (ADR 0047). */
export const PAGE_SIZE = 100;

/** A shop domain as people copy it: any case, with a scheme, `www.` or a trailing slash. */
export function normalizeShopDomain(value: string): string {
  let v = value.trim().toLowerCase();
  for (const scheme of ["https://", "http://"])
    if (v.startsWith(scheme)) v = v.slice(scheme.length);
  const slash = v.indexOf("/");
  if (slash >= 0) v = v.slice(0, slash);
  return v;
}

/** Whether a value is a host such as example.myshopify.com, checked label by label. */
export function isShopDomain(value: string): boolean {
  if (value.length < 4 || value.length > 253) return false;
  const labels = value.split(".");
  if (labels.length < 2) return false;
  return labels.every(
    (l) => l.length >= 1 && l.length <= 63 && /^[a-z0-9-]+$/.test(l) && !l.startsWith("-"),
  );
}

const shopDomain = z
  .string()
  .transform(normalizeShopDomain)
  .refine(isShopDomain, "isn't a shop domain such as example.myshopify.com");

export const credentialsSchema = z.object({
  /** The shop's domain, such as example.myshopify.com. */
  shopDomain,
  /** The shop's private API token, from Settings, Integrations, View API token in Judge.me. */
  apiToken: z.string().trim().min(1).max(500),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export { shopDomain as shopDomainSchema };

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/**
 * Judge.me documents no rate limit, so the connector sends at most one call a second per shop
 * (ADR 0047: 60 a minute) and backs off on a 429. Tests set the interval to 0.
 */
export const PACING = {
  intervalMs: 1000,
  /** A 429 waits at least this long before the same call is sent again. */
  retryAfter429Ms: 5000,
};
/** 429s in a row for one call before the run gives up and the runner retries it later. */
const MAX_429_RETRIES = 5;

// When each shop may next send, by its domain (not a secret).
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
  const key = ctx.credentials.shopDomain;
  const now = Date.now();
  const at = Math.max(now, nextSendAt.get(key) ?? 0);
  nextSendAt.set(key, at + PACING.intervalMs);
  await sleep(at - now, ctx.signal);
}

const errorBody = z
  .object({ message: z.string().optional(), error: z.string().optional() })
  .loose();

/** A short reason from Judge.me's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) detail = parsed.data.message ?? parsed.data.error ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return `Judge.me ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function judgeMeError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A token Judge.me doesn't accept for the shop: only the right one mends it.
  if (status === 401) {
    return new ReauthRequiredError(
      `${summary}. Copy the private API token from Judge.me's Settings, Integrations, View API token, and paste it again with the shop's domain`,
    );
  }
  // The API may need a plan the shop doesn't have (ADR 0047).
  if (status === 403) {
    return new AccessDeniedError(`${summary}. The shop's Judge.me plan may not include API access`);
  }
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after >= 1 ? after : 5);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

/**
 * One GET, paced and authorized, as parsed JSON. A 429 sleeps and is sent again, a few times,
 * before it's left to the runner.
 */
export async function judgeMeGet(
  ctx: CallContext,
  path: string,
  params: Readonly<Record<string, string>>,
  what: string,
): Promise<unknown> {
  const url = new URL(`${API_BASE}${path}`);
  url.searchParams.set("shop_domain", ctx.credentials.shopDomain);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    await pace(ctx);
    let res: Response;
    try {
      res = await ctx.http(
        new Request(url, {
          headers: { "X-Api-Token": ctx.credentials.apiToken.trim(), Accept: "application/json" },
          signal: ctx.signal,
        }),
      );
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw new TransientError(`Judge.me ${what} failed: ${(error as Error).name}`);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new TransientError(
          `Judge.me ${what} returned ${res.status} with a body that isn't JSON`,
        );
      }
    }
    const error = judgeMeError(res.status, text, res.headers.get("retry-after"));
    if (error instanceof RateLimitedError && attempt < MAX_429_RETRIES) {
      const wait = Math.max(PACING.retryAfter429Ms, (error.retryAfterSeconds ?? 0) * 1000);
      await sleep(PACING.retryAfter429Ms > 0 ? wait : 0, ctx.signal);
      continue;
    }
    throw error;
  }
}

const page = z
  .object({ reviews: z.array(z.unknown()), per_page: z.union([z.number(), z.string()]).nullish() })
  .loose();
const withId = z.object({ id: z.union([z.number(), z.string()]) }).loose();

/** Pages read at most: 2,000 pages is 200,000 reviews (ADR 0047, open question 7). */
export const MAX_PAGES = 2000;

/**
 * Every review `GET /reviews` lists, product and store, a page at a time by `page` and
 * `per_page`, until a page comes back short or empty. A page that repeats the one before (an API that
 * ignored `page`) fails the run rather than loop.
 */
export async function* listReviews(ctx: CallContext): AsyncGenerator<unknown> {
  let previous: string | null = null;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const parsed = page.safeParse(
      await judgeMeGet(
        ctx,
        "/reviews",
        { page: String(n), per_page: String(PAGE_SIZE) },
        "the reviews",
      ),
    );
    // Anything but a list fails: read as no rows, a load could replace real ones with nothing.
    if (!parsed.success)
      throw new PermanentError("Judge.me answered the reviews in an unknown shape");
    const { reviews } = parsed.data;
    const first = withId.safeParse(reviews[0]);
    const marker = first.success ? String(first.data.id) : null;
    if (marker !== null && marker === previous) {
      throw new PermanentError("Judge.me repeated a page listing the reviews");
    }
    previous = marker;
    yield* reviews;
    // A short page is the last; Judge.me says how many a page held, if it served fewer than asked.
    const served = Number(parsed.data.per_page ?? PAGE_SIZE);
    const size = Number.isInteger(served) && served > 0 ? Math.min(served, PAGE_SIZE) : PAGE_SIZE;
    if (reviews.length === 0 || reviews.length < size) return;
  }
  throw new PermanentError(
    `This shop has more than ${MAX_PAGES * PAGE_SIZE} reviews, more than one daily pass can read`,
  );
}
