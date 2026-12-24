// Calls to Skio's GraphQL API: https://code.skio.com/. A login is the API token a store's Skio
// dashboard makes, sent as `Authorization: API <token>`. Skio can't limit a token to reading, so
// this client only ever sends queries: `skioQuery` refuses any other operation, and a test fails
// the build if the package holds a mutation, as ADR 0057 asks. Neither the token nor a body is ever logged.

import {
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_URL = "https://graphql.skio.com/v1/graphql";

export const credentialsSchema = z.object({
  /** The store's API token, from API & Integrations, then API, in the Skio dashboard. */
  apiToken: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** The connector's clock, so tests can fix today. */
export const CLOCK = { now: (): Date => new Date() };

/** Skio documents no wait for its per-minute limit: a minute is the most one can need. */
const RATE_LIMIT_WAIT_SECONDS = 60;

/**
 * Whether a GraphQL document is one read-only operation: it must open with `query` (after
 * comments and blanks). A mutation or subscription is refused before anything is sent.
 */
export function isQueryDocument(document: string): boolean {
  const text = document.replace(/#[^\n]*/g, "").trim();
  return /^query\b/.test(text) && !/\b(mutation|subscription)\s*[A-Za-z_]*\s*[({]/.test(text);
}

const errorEntry = z
  .object({
    message: z.string().optional(),
    extensions: z.object({ code: z.string().optional() }).loose().optional(),
  })
  .loose();
const body = z
  .object({
    data: z.record(z.string(), z.unknown()).nullable().optional(),
    errors: z.array(errorEntry).optional(),
  })
  .loose();

/** Sorts a failed call into an SDK error: an HTTP status, or the first GraphQL error's code. */
export function skioError(status: number, code: string, retryAfter: string | null): Error {
  const summary = `Skio ${status}${code ? `: ${code.slice(0, 100)}` : ""}`;
  const after = Number(retryAfter);
  const wait = Number.isFinite(after) && after > 0 ? after : RATE_LIMIT_WAIT_SECONDS;
  if (status === 429 || /rate.?limit|too many requests/i.test(code)) {
    return new RateLimitedError(summary, wait);
  }
  // An invalid, revoked or missing token: only a new one mends it.
  if (status === 401 || status === 403 || code === "access-denied" || /unauthorized/i.test(code)) {
    return new ReauthRequiredError(`${summary}. Make a new API token in Skio and paste it`);
  }
  if (status >= 500 || status === 408 || /internal error/i.test(code)) {
    return new TransientError(summary);
  }
  return new PermanentError(summary);
}

/**
 * One query, authorized, as its `data`. Skio answers most failures with HTTP 200 and an `errors`
 * list, so both are checked. Only the error's code or short message is kept, never the body.
 */
export async function skioQuery(
  ctx: CallContext,
  document: string,
  variables: Readonly<Record<string, unknown>>,
  what: string,
): Promise<Record<string, unknown>> {
  if (!isQueryDocument(document)) {
    throw new PermanentError(`Backcast only reads from Skio: ${what} isn't a query`);
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(API_URL, {
        method: "POST",
        headers: {
          Authorization: `API ${ctx.credentials.apiToken.trim()}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ query: document, variables }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Skio ${what} failed: ${(error as Error).name}`);
  }
  const text = await res.text();
  let parsed: z.infer<typeof body> | null = null;
  try {
    const result = body.safeParse(JSON.parse(text));
    if (result.success) parsed = result.data;
  } catch {
    // Not JSON: the status says what it can.
  }
  const first = parsed?.errors?.[0];
  const code = first?.extensions?.code ?? first?.message ?? "";
  if (!res.ok) throw skioError(res.status, code, res.headers.get("retry-after"));
  if (first) throw skioError(res.status, code, res.headers.get("retry-after"));
  if (!parsed?.data) {
    throw new TransientError(`Skio answered ${what} with no data`);
  }
  return parsed.data;
}

/** A Skio timestamp, which must carry its offset, as an ISO instant; null when empty. */
export function instantOf(raw: unknown, what: string): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !/(Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
    // Skio documents timestamptz with an offset: a time without one isn't guessed at.
    throw new PermanentError(`Skio sent ${what} without a time zone offset`);
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new PermanentError(`Skio sent ${what} that isn't a time`);
  return new Date(ms).toISOString();
}

const site = z
  .object({
    id: z.uuid(),
    currencyCode: z.string().regex(/^[A-Z]{3}$/),
    ianaTimezone: z.string().nullable().optional(),
  })
  .loose();
const siteHolder = z.object({ Site: site.nullable().optional() }).loose();
const siteData = z
  .object({
    Subscriptions: z.array(siteHolder),
    Products: z.array(siteHolder),
  })
  .loose();

/**
 * The token's store. Skio has no query for it without its id, so it's read through the store's
 * first subscription or product, each of which names its store.
 */
export const SITE_QUERY = `query SkioSite {
  Subscriptions(limit: 1) { Site { id currencyCode ianaTimezone } }
  Products(limit: 1) { Site { id currencyCode ianaTimezone } }
}`;

export interface Site {
  id: string;
  currency: string;
  /** The store's IANA zone, kept for reference: days are the brand's (ADR 0057). Null if unset. */
  timeZone: string | null;
}

/** The store the token reaches. */
export async function readSite(ctx: CallContext): Promise<Site> {
  const parsed = siteData.safeParse(await skioQuery(ctx, SITE_QUERY, {}, "store"));
  if (!parsed.success) throw new PermanentError("Skio answered the store in an unknown shape");
  const found = [...parsed.data.Subscriptions, ...parsed.data.Products]
    .map((holder) => holder.Site)
    .find((s) => s !== null && s !== undefined);
  if (!found) {
    throw new PermanentError(
      "This Skio store has no subscriptions or products yet, so Skio can't say which store the token reaches",
    );
  }
  const zone = found.ianaTimezone?.trim();
  return { id: found.id, currency: found.currencyCode, timeZone: zone ? zone : null };
}
