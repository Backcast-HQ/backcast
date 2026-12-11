// Klaviyo's JSON:API: authorized requests, paging, and errors mapped to the SDK's.
import {
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorContext,
  type RefreshContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API = "https://a.klaviyo.com/api";

/** The API revision every request names. Klaviyo supports a revision for two years. */
export const REVISION = "2025-10-15";

/** Where an OAuth app's tokens are granted and refreshed. */
export const TOKEN_URL = "https://a.klaviyo.com/oauth/token";

/** A private API key. It reaches exactly one Klaviyo account. */
export const klaviyoApiKey = z.object({ apiKey: z.string().regex(/^pk_\S+$/) });

/**
 * An install of an OAuth app on one Klaviyo account: an agency's one app, installed on each
 * brand's account by signing in. The refresh token lasts until the app is uninstalled (or goes
 * unused for 90 days); the access token lasts an hour.
 */
export const klaviyoOAuth = z.object({
  /** The app the account installed; refreshing needs its ID and secret. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  accessToken: z.string(),
});

export const klaviyoCredentials = z.union([klaviyoApiKey, klaviyoOAuth]);
export type KlaviyoCredentials = z.infer<typeof klaviyoCredentials>;

/** The Authorization header for either kind of credentials. */
export function authorization(credentials: KlaviyoCredentials): string {
  return "apiKey" in credentials
    ? `Klaviyo-API-Key ${credentials.apiKey}`
    : `Bearer ${credentials.accessToken}`;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive(),
});

/**
 * Trades an install's refresh token for a new access token, keeping a refresh token Klaviyo
 * rotates. A private API key has nothing to refresh: one Klaviyo refused needs a new key.
 */
export async function refreshKlaviyo(
  ctx: RefreshContext<KlaviyoCredentials>,
  now: () => number = Date.now,
): Promise<{ credentials: KlaviyoCredentials; expiresAt: string | null }> {
  const credentials = ctx.credentials;
  if ("apiKey" in credentials) {
    throw new ReauthRequiredError("Klaviyo refused the private API key");
  }
  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString(
    "base64",
  );
  let res: Response;
  try {
    res = await ctx.http(
      new Request(TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: credentials.refreshToken,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Klaviyo token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    const code =
      z.object({ error: z.string() }).safeParse(safeJson(text)).data?.error ?? `HTTP ${res.status}`;
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Klaviyo token refresh: ${code}`);
    }
    if (res.status === 429) throw new RateLimitedError("Klaviyo token refresh was rate limited");
    // The app was uninstalled from the account, or its refresh token went unused for 90 days:
    // only signing in again mends it.
    if (code === "invalid_grant") {
      throw new ReauthRequiredError(`Klaviyo refused the refresh token (${code})`);
    }
    // invalid_client (a 401): the app's secret was rotated. Each login keeps its own copy of it,
    // and signing in again through the edited app replaces that copy.
    if (code === "invalid_client" || res.status === 401) {
      throw new ReauthRequiredError(`Klaviyo refused the app's credentials (${code})`);
    }
    // invalid_request and the rest: a request Backcast got wrong, which signing in won't fix.
    throw new PermanentError(`Klaviyo token refresh: ${code}`);
  }
  const token = tokenResponse.safeParse(safeJson(text));
  if (!token.success) {
    throw new TransientError(`Klaviyo token refresh returned ${res.status} without a token`);
  }
  return {
    credentials: {
      ...credentials,
      accessToken: token.data.access_token,
      refreshToken: token.data.refresh_token ?? credentials.refreshToken,
    },
    expiresAt: new Date(now() + token.data.expires_in * 1000).toISOString(),
  };
}

type Ctx = Pick<ConnectorContext<unknown, KlaviyoCredentials>, "credentials" | "http" | "signal">;

/**
 * Longer than this and a 429 is a daily allowance running out, not a burst limit: the reporting
 * endpoints allow 225 requests a day per account. The runner waits at most five minutes.
 */
const LONGEST_WAIT_SECONDS = 300;

const errorBody = z.object({
  errors: z.array(z.object({ code: z.string().optional(), detail: z.string().optional() })),
});

/** Sends a request with the key or token and revision, and returns the parsed JSON or throws. */
export async function klaviyoJson(
  ctx: Ctx,
  url: string,
  what: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: authorization(ctx.credentials),
    revision: REVISION,
    Accept: "application/vnd.api+json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/vnd.api+json";
  const init: RequestInit = { headers, signal: ctx.signal };
  if (body !== undefined) {
    init.method = "POST";
    init.body = JSON.stringify(body);
  }
  const res = await ctx.http(new Request(url, init));
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  throw classifyKlaviyoError(res.status, text, what, res.headers.get("retry-after"));
}

/** Every resource of a JSON:API collection, following `links.next`. */
export async function klaviyoPages(ctx: Ctx, url: string, what: string) {
  const page = z.object({
    data: z.array(z.object({ id: z.string(), attributes: z.record(z.string(), z.unknown()) })),
    links: z.object({ next: z.string().nullable().optional() }).optional(),
  });
  const all: z.infer<typeof page>["data"] = [];
  for (let next: string | null | undefined = url; next;) {
    const body = page.parse(await klaviyoJson(ctx, next, what));
    all.push(...body.data);
    next = body.links?.next;
  }
  return all;
}

/**
 * Maps a Klaviyo error to an SDK error. A 401 (a bad or revoked key, or an expired or revoked
 * access token) or a 403 (a missing scope) needs a refresh or new credentials: the runner refreshes
 * an app's token once, and anything else waits for a person.
 */
export function classifyKlaviyoError(
  status: number,
  body: string,
  what: string,
  retryAfter: string | null = null,
  now: Date = new Date(),
): Error {
  const detail = errorBody.safeParse(safeJson(body)).data?.errors[0]?.detail ?? "";
  const summary = `${what} returned ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
  if (status === 401 || status === 403) return new ReauthRequiredError(summary);
  if (status === 429) {
    const seconds = /^\d+$/.test(retryAfter?.trim() ?? "") ? Number(retryAfter) : undefined;
    if (seconds !== undefined && seconds > LONGEST_WAIT_SECONDS) {
      const resetsAt = new Date(now.getTime() + seconds * 1000).toISOString();
      return new QuotaExhaustedError(summary, resetsAt, "account");
    }
    return new RateLimitedError(summary, seconds);
  }
  if (status === 408 || status >= 500) return new TransientError(summary);
  return new PermanentError(summary);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
