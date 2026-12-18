// Calls to Pinterest's REST API (v5). The access token goes in an `Authorization: Bearer` header,
// never the URL. Access tokens last 30 days; the refresh token is a continuous one, which lasts 60
// days and is replaced on every refresh, so a login refreshed at least that often never lapses.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v5";
export const API_BASE = `https://api.pinterest.com/${API_VERSION}`;
export const TOKEN_URL = `${API_BASE}/oauth/token`;

export const credentialsSchema = z.object({
  /** The Pinterest app the login was granted to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  /** A continuous refresh token: 60 days, replaced on every refresh. */
  refreshToken: z.string().min(1),
  /** Lasts 30 days; refreshed before it runs out. */
  accessToken: z.string(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Pinterest's error body: its own code and a message. Neither ever holds a token. */
const errorBody = z.object({ code: z.number().optional(), message: z.string().optional() });

function reason(status: number, text: string): string {
  let message = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { code, message: said } = parsed.data;
      message = [code === undefined ? "" : `code ${code}`, said?.slice(0, 300) ?? ""]
        .filter(Boolean)
        .join(", ");
    }
  } catch {
    // Not JSON: the status says enough.
  }
  return `Pinterest ${status}${message ? `: ${message}` : ""}`;
}

/** Sorts a failed response into an SDK error. */
export function pinterestError(
  status: number,
  text: string,
  retryAfter: string | null,
): ConnectorError {
  const summary = reason(status, text);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the user has no Business Access role on the ad account (Admin, Analyst or Campaign
  // Manager); 404: no such ad account, or one this user can't see.
  if (status === 403 || status === 404) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 400 (a bad column, a range past what Pinterest keeps) fails the same way each time.
  return new PermanentError(summary);
}

/** The URL for a path and parameters. Arrays go comma-separated, as Pinterest's GETs take them. */
export function apiUrl(path: string, params: Record<string, string | readonly string[]> = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    search.set(key, typeof value === "string" ? value : value.join(","));
  }
  const query = search.toString();
  return `${API_BASE}${path}${query ? `?${query}` : ""}`;
}

/**
 * One call to a URL. `auth` false is for the report file, a signed link to Pinterest's storage
 * that must not be sent the token.
 */
export async function send(
  ctx: CallContext,
  url: string,
  init: { method?: "GET" | "POST"; body?: unknown; auth?: boolean } = {},
): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (init.auth !== false) headers.Authorization = `Bearer ${ctx.credentials.accessToken}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        method: init.method ?? "GET",
        headers,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Pinterest request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (init.auth === false) {
      // The report link lasts five minutes: an expired one is fetched afresh on the retry.
      throw new TransientError(`Pinterest report download returned ${res.status}`);
    }
    throw pinterestError(res.status, text, res.headers.get("retry-after"));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Pinterest returned ${res.status} with a body that isn't JSON`);
  }
}

export function pinterestGet(
  ctx: CallContext,
  path: string,
  params: Record<string, string | readonly string[]> = {},
): Promise<unknown> {
  return send(ctx, apiUrl(path, params));
}

/** Every item of a paged list, following `bookmark` until Pinterest sends none. */
export async function pinterestPages(
  ctx: CallContext,
  path: string,
  params: Record<string, string | readonly string[]> = {},
): Promise<unknown[]> {
  const page = z.object({
    items: z.array(z.unknown()).default([]),
    bookmark: z.string().nullable().optional(),
  });
  const items: unknown[] = [];
  let bookmark: string | null | undefined;
  do {
    const data = page.parse(
      await pinterestGet(ctx, path, {
        ...params,
        page_size: "250",
        ...(bookmark ? { bookmark } : {}),
      }),
    );
    items.push(...data.items);
    bookmark = data.bookmark;
  } while (bookmark);
  return items;
}

/** The signed-in user's id, which keys the login. */
export async function userId(ctx: CallContext): Promise<string> {
  const me = z
    .object({ id: z.string().regex(/^\d+$/) })
    .parse(await pinterestGet(ctx, "/user_account"));
  return me.id;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** The Basic header Pinterest's token endpoint takes: the app's id and secret. */
export function basicAuth(clientId: string, clientSecret: string): string {
  // Pinterest's ids and secrets are ASCII, which btoa takes.
  return `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
}

/**
 * Trades the refresh token for a new access token, keeping the refresh token Pinterest sends with
 * it: a continuous refresh token is replaced on each use.
 */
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
    throw new TransientError(`Pinterest token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Pinterest token refresh: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new RateLimitedError("Pinterest token refresh was rate limited");
    // 400: a refresh token past its 60 days, or revoked. Only signing in again mends it.
    if (res.status === 400) {
      throw new ReauthRequiredError(`Pinterest refused the refresh token (HTTP ${res.status})`);
    }
    // 401 and the rest: the stored app's id or secret is wrong, which reconnecting won't fix.
    throw new PermanentError(`Pinterest token refresh: HTTP ${res.status}`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`Pinterest token refresh returned ${res.status} without a token`);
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
