// Calls to Okendo's Merchant REST API, version 2025-02-01:
// https://docs.okendo.io/docs/merchant-rest-api/quick-start. A login is a store's Okendo User ID and
// Merchant API key, sent with HTTP Basic Auth on every call, with the `okendo-api-version` header.
// Neither the key nor a URL is ever logged.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.okendo.io/enterprise";
export const API_VERSION = "2025-02-01";
/** The most `GET /reviews` returns in one page. */
export const PAGE_SIZE = 100;

export const credentialsSchema = z.object({
  /** The store's Okendo User ID, from the integration settings in the Okendo app. */
  userId: z.string().trim().min(1).max(100),
  /** The store's 32-character Merchant API key, from the same settings. */
  apiKey: z.string().trim().min(1).max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/**
 * Okendo allows "a consistent rate of 2 requests per second, with a small burst capacity above
 * that", so the connector sends at most 2 a second per store, across both streams. Tests set the
 * interval to 0.
 */
export const PACING = {
  intervalMs: 500,
  /** A 429 waits at least this long before the same call is sent again. */
  retryAfter429Ms: 2000,
};
/** 429s in a row for one call before the run gives up and the runner retries it later. */
const MAX_429_RETRIES = 5;

// When each store may next send, by its User ID (not a secret).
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
  const key = ctx.credentials.userId.trim();
  const now = Date.now();
  const at = Math.max(now, nextSendAt.get(key) ?? 0);
  nextSendAt.set(key, at + PACING.intervalMs);
  await sleep(at - now, ctx.signal);
}

const errorBody = z.object({ message: z.string().optional() }).loose();

/** A short reason from Okendo's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) detail = parsed.data.message ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return `Okendo ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function okendoError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A User ID and key Okendo doesn't accept: only new ones mend it.
  if (status === 401) {
    return new ReauthRequiredError(
      `${summary}. Copy the Okendo User ID and Merchant API key from the Okendo app's integration settings and paste them again`,
    );
  }
  // The store has no Merchant API access (ADR 0047, open question 1).
  if (status === 403) {
    return new AccessDeniedError(
      `${summary}. The store may not have Merchant API access: ask Okendo support to turn it on`,
    );
  }
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after >= 1 ? after : 2);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

function basic(credentials: Credentials): string {
  const pair = `${credentials.userId.trim()}:${credentials.apiKey.trim()}`;
  return `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
}

/**
 * One GET, paced and authorized, as parsed JSON. `path` is the API path with its query, as
 * Okendo's `nextUrl` gives it. A 429 sleeps and is sent again, a few times, before it's left to
 * the runner.
 */
export async function okendoGet(ctx: CallContext, path: string, what: string): Promise<unknown> {
  // nextUrl is relative to the base path; anything else (another host) is refused.
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new PermanentError(`Okendo sent a next page for ${what} Backcast can't follow`);
  }
  const url = new URL(`${API_BASE}${path}`);
  if (url.origin !== new URL(API_BASE).origin) {
    throw new PermanentError(`Okendo sent a next page for ${what} Backcast can't follow`);
  }
  for (let attempt = 0; ; attempt++) {
    await pace(ctx);
    let res: Response;
    try {
      res = await ctx.http(
        new Request(url, {
          headers: {
            Authorization: basic(ctx.credentials),
            "okendo-api-version": API_VERSION,
            Accept: "application/json",
          },
          signal: ctx.signal,
        }),
      );
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw new TransientError(`Okendo ${what} failed: ${(error as Error).name}`);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new TransientError(
          `Okendo ${what} returned ${res.status} with a body that isn't JSON`,
        );
      }
    }
    const error = okendoError(res.status, text, res.headers.get("retry-after"));
    if (error instanceof RateLimitedError && attempt < MAX_429_RETRIES) {
      const wait = Math.max(PACING.retryAfter429Ms, (error.retryAfterSeconds ?? 0) * 1000);
      await sleep(PACING.retryAfter429Ms > 0 ? wait : 0, ctx.signal);
      continue;
    }
    throw error;
  }
}

const page = z.object({ reviews: z.array(z.unknown()), nextUrl: z.string().nullish() }).loose();

/**
 * Every review `GET /reviews` lists for these filters, a page at a time, following `nextUrl`
 * until there's none.
 */
export async function* listReviews(
  ctx: CallContext,
  filters: Readonly<Record<string, string>>,
): AsyncGenerator<unknown> {
  const first = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE) });
  let path: string | null = `/reviews?${first.toString()}`;
  const seen = new Set<string>();
  while (path !== null) {
    const parsed = page.safeParse(await okendoGet(ctx, path, "the reviews"));
    // Anything but a list fails: read as no rows, a load could replace real ones with nothing.
    if (!parsed.success)
      throw new PermanentError("Okendo answered the reviews in an unknown shape");
    yield* parsed.data.reviews;
    const next = parsed.data.nextUrl ?? null;
    if (next !== null && seen.has(next)) {
      throw new PermanentError("Okendo repeated a page listing the reviews");
    }
    if (next !== null) seen.add(next);
    path = next;
  }
}
