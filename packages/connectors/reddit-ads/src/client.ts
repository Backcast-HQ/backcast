// Calls to Reddit's Ads API (v3). The access token goes in an `Authorization: Bearer` header,
// never the URL, and every call names Backcast in its User-Agent, as Reddit asks of every client.
// Access tokens last a day; the refresh token from a permanent grant is long-lived, and the token
// endpoint takes the app's ID and secret as HTTP Basic credentials.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v3";
export const API_BASE = `https://ads-api.reddit.com/api/${API_VERSION}`;
export const AUTHORIZE_URL = "https://www.reddit.com/api/v1/authorize";
export const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
/** Read-only access to the ad accounts the user can open. */
export const SCOPE = "adsread";
/** Reddit refuses requests without a descriptive User-Agent. */
export const USER_AGENT = "backcast:reddit-ads-connector:v1 (+https://backcasthq.com)";

export const credentialsSchema = z.object({
  /** The Reddit app (OAuth client) the login was granted to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  /** Refreshed before it runs out. */
  accessToken: z.string(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Reddit's error body: `{ error: { code, message } }`. None ever holds a token. */
const errorBody = z.object({
  error: z
    .object({ code: z.union([z.string(), z.number()]).optional(), message: z.string().optional() })
    .optional(),
  message: z.string().optional(),
});

function parseError(text: string): { code?: string; message?: string } {
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (!parsed.success) return {};
    const code = parsed.data.error?.code;
    const message = parsed.data.error?.message ?? parsed.data.message;
    return {
      ...(code !== undefined ? { code: String(code) } : {}),
      ...(message ? { message } : {}),
    };
  } catch {
    return {}; // Not JSON: the status says enough.
  }
}

/** Sorts a failed response into an SDK error. */
export function redditError(
  status: number,
  text: string,
  retryAfter: string | null,
): ConnectorError {
  const body = parseError(text);
  const message = [body.code, (body.message ?? "").slice(0, 300)].filter(Boolean).join(", ");
  const summary = `Reddit ${status}${message ? `: ${message}` : ""}`;
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the user has no role on the ad account; 404: no such ad account, or one they can't see.
  if (status === 403 || status === 404) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 400 and 422 (a bad field, a range past what Reddit keeps) fail the same way each time.
  return new PermanentError(summary);
}

/** The URL for a path and parameters. */
export function apiUrl(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return `${API_BASE}${path}${query ? `?${query}` : ""}`;
}

/** One call to a full URL, with the token; a body makes it a JSON POST. */
export async function redditCall(ctx: CallContext, url: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${ctx.credentials.accessToken}`,
          "User-Agent": USER_AGENT,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Reddit request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw redditError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Reddit returned ${res.status} with a body that isn't JSON`);
  }
}

const page = z.object({
  data: z.array(z.record(z.string(), z.unknown())).default([]),
  pagination: z.object({ next_url: z.string().nullish() }).nullish(),
});

/**
 * Every item of a paged list: each page is `{ data: [...], pagination: { next_url } }`, and the
 * next page's full URL comes until Reddit sends none. Only a next URL on Reddit's own Ads API host
 * is followed, so the token never goes anywhere else.
 */
export async function redditPages(
  ctx: CallContext,
  path: string,
  params: Record<string, string> = {},
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let url: string | undefined = apiUrl(path, { page_size: "1000", ...params });
  while (url) {
    const data = page.parse(await redditCall(ctx, url));
    out.push(...data.data);
    const next = data.pagination?.next_url;
    url = next && next.startsWith(`${API_BASE}/`) ? next : undefined;
  }
  return out;
}

/** The signed-in user's id, which keys the login. */
export async function userId(ctx: CallContext): Promise<string> {
  const body = z
    .object({ data: z.object({ id: z.string().min(1) }) })
    .parse(await redditCall(ctx, apiUrl("/me")));
  return body.data.id;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** The app's ID and secret as HTTP Basic credentials, as Reddit's token endpoint takes them. */
export function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

/** Trades the refresh token for a new access token, keeping a replaced refresh token if one comes. */
export async function refreshAccessToken(
  ctx: CallContext,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { clientId, clientSecret, refreshToken } = ctx.credentials;
  let res: Response;
  try {
    res = await ctx.http(
      new Request(TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: basicAuth(clientId, clientSecret),
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Reddit token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Reddit token refresh: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new RateLimitedError("Reddit token refresh was rate limited");
    // 401: the stored app's id or secret is wrong, which reconnecting won't fix.
    if (res.status === 401) throw new PermanentError(`Reddit token refresh: HTTP ${res.status}`);
    // 400 and the rest: a revoked refresh token (the user removed the app). Only signing in again
    // mends it.
    throw new ReauthRequiredError(`Reddit refused the refresh token (HTTP ${res.status})`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    // Reddit answers a revoked refresh token with 200 and `{ "error": "invalid_grant" }`.
    if (/invalid_grant/.test(text)) {
      throw new ReauthRequiredError("Reddit refused the refresh token (invalid_grant)");
    }
    throw new TransientError(`Reddit token refresh returned ${res.status} without a token`);
  }
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? refreshToken,
    },
    expiresAt: new Date(now() + token.expires_in * 1000).toISOString(),
  };
}
