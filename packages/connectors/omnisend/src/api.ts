// Calls to Omnisend's API, version 2026-03-15: https://api-docs.omnisend.com/reference/overview.
// A login is a brand's API key, sent as `Authorization: Omnisend-API-Key <key>` with the
// `Omnisend-Version` header on every request. A key belongs to one brand. Neither the key nor a
// URL is ever logged, and no error carries Omnisend's text beyond a short reason.

import {
  AccessDeniedError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.omnisend.com/api";
export const VERSION = "2026-03-15";
/** The most a list returns in one page. */
export const PAGE_SIZE = 250;
/** Pages a list may run to before the read stops trusting it. */
const MAX_PAGES = 1_000;
/**
 * A wait longer than this on a 429 is the analytics API's daily allowance (55 requests a brand),
 * not its per-minute one: waiting inside the run wouldn't help, so the stream waits for it.
 */
const DAILY_WAIT_SECONDS = 600;

export const credentialsSchema = z.object({
  /** A brand's API key, from Store settings, then API keys, in Omnisend. */
  apiKey: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Omnisend's problem body: `title` and `detail`, or an older `error`. */
const problem = z
  .object({
    title: z.string().optional(),
    detail: z.string().optional(),
    error: z.string().optional(),
    retryAfter: z.number().optional(),
  })
  .loose();

function parseProblem(text: string): z.infer<typeof problem> {
  try {
    const parsed = problem.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** A short reason from Omnisend's error body, never its whole text. */
function reason(status: number, body: z.infer<typeof problem>): string {
  const detail = body.detail ?? body.error ?? body.title ?? "";
  return `Omnisend ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. `now` dates a daily allowance's refill. */
export function omnisendError(
  status: number,
  text: string,
  retryAfter: string | null,
  now: Date = new Date(),
): Error {
  const body = parseProblem(text);
  const summary = reason(status, body);
  // A key Omnisend doesn't accept: deleted or mistyped. Only a new key mends it.
  if (status === 401) {
    return new ReauthRequiredError(`${summary}. Make a new API key in Omnisend and paste it`);
  }
  // The key works but may not read this: a key made with custom access lacks a permission.
  if (status === 403) {
    return new AccessDeniedError(
      `${summary}. Give the API key read access to campaigns, automations, reports and brand in Omnisend`,
    );
  }
  if (status === 429) {
    const header = Number(retryAfter);
    const seconds =
      Number.isFinite(header) && header > 0
        ? header
        : body.retryAfter !== undefined && body.retryAfter > 0
          ? body.retryAfter
          : 60;
    if (seconds > DAILY_WAIT_SECONDS) {
      return new QuotaExhaustedError(
        `${summary}. Omnisend's reports allow 55 requests a day per brand`,
        new Date(now.getTime() + seconds * 1000).toISOString(),
      );
    }
    return new RateLimitedError(summary, seconds);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 400, 404, 410 (a retired API version) and 415: the request is wrong, and retrying won't help.
  return new PermanentError(summary);
}

/** One call as parsed JSON. `url` is a full URL on Omnisend's API, never another host. */
export async function omnisendJson(
  ctx: CallContext,
  url: URL,
  what: string,
  body?: unknown,
): Promise<unknown> {
  if (url.origin !== new URL(API_BASE).origin || !url.pathname.startsWith("/api/")) {
    throw new PermanentError(`Omnisend pointed ${what} at another host`);
  }
  const headers: Record<string, string> = {
    Authorization: `Omnisend-API-Key ${ctx.credentials.apiKey.trim()}`,
    "Omnisend-Version": VERSION,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        method: body === undefined ? "GET" : "POST",
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Omnisend ${what} failed: ${(error as Error).name}`);
  }
  const text = await res.text();
  if (!res.ok) throw omnisendError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Omnisend ${what} returned ${res.status} with a body that isn't JSON`);
  }
}

/** A path on Omnisend's API with its query. */
export function apiUrl(path: string, params: Readonly<Record<string, string>> = {}): URL {
  const url = new URL(`${API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
}

export const brandSchema = z.object({
  brandID: z.string().min(1).max(100),
  name: z.string().nullish(),
  website: z.string().nullish(),
  currency: z.string().nullish(),
  timezone: z.string().nullish(),
});
export type Brand = z.infer<typeof brandSchema>;

/** The brand the key belongs to. */
export async function currentBrand(ctx: CallContext): Promise<Brand> {
  const body = brandSchema.safeParse(
    await omnisendJson(ctx, apiUrl("/brands/current"), "Omnisend brand"),
  );
  if (!body.success) throw new PermanentError("Omnisend answered the brand in an unknown shape");
  return body.data;
}

const page = z
  .object({
    paging: z
      .object({
        cursors: z.object({ after: z.string().nullish() }).loose().optional(),
        hasMore: z.boolean().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

/**
 * Every object of a cursor-paged list (`limit`, `after`), newest first. `stopWhen` ends the list
 * early once it returns true, when the caller has found what it needs. Anything but a list fails:
 * read as nothing, a load could replace real names with none.
 */
export async function* listPages(
  ctx: CallContext,
  path: string,
  key: string,
  what: string,
  stopWhen: () => boolean = () => false,
): AsyncGenerator<unknown> {
  let after: string | null = null;
  const seen = new Set<string>();
  for (let n = 0; n < MAX_PAGES; n++) {
    const params: Record<string, string> = { limit: String(PAGE_SIZE), view: "summary" };
    if (after !== null) params.after = after;
    const body = await omnisendJson(ctx, apiUrl(path, params), what);
    const parsed = page.safeParse(body);
    const items = (body as Record<string, unknown> | null)?.[key];
    if (!parsed.success || !Array.isArray(items)) {
      throw new PermanentError(`Omnisend answered ${what} in an unknown shape`);
    }
    yield* items;
    const next = parsed.data.paging?.cursors?.after ?? null;
    if (stopWhen() || !parsed.data.paging?.hasMore || next === null || items.length === 0) return;
    if (seen.has(next)) throw new PermanentError(`Omnisend repeated a page listing ${what}`);
    seen.add(next);
    after = next;
  }
  throw new PermanentError(`Omnisend listed more than ${MAX_PAGES} pages of ${what}`);
}
