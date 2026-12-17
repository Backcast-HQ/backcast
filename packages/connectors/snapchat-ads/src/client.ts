// Calls to Snap's Marketing API (v1). The access token goes in an `Authorization: Bearer` header,
// never the URL. Access tokens last an hour; the refresh token is long-lived, and the one Snap sends
// back with each refresh is kept in case it was replaced.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v1";
export const API_BASE = `https://adsapi.snapchat.com/${API_VERSION}`;
export const AUTHORIZE_URL = "https://accounts.snapchat.com/login/oauth2/authorize";
export const TOKEN_URL = "https://accounts.snapchat.com/login/oauth2/access_token";
export const SCOPE = "snapchat-marketing-api";

export const credentialsSchema = z.object({
  /** The Snap app (OAuth client) the login was granted to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  /** Lasts an hour; refreshed before it runs out. */
  accessToken: z.string(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/**
 * A stats response too large for Snap to send at once (`E9001`). The reader splits the span and
 * asks again, so it never reaches the run as a failure unless one day alone is too large.
 */
export class TooLargeError extends PermanentError {}

/** Snap's error body: its own code and messages. None ever holds a token. */
const errorBody = z.object({
  error_code: z.string().optional(),
  display_message: z.string().optional(),
  debug_message: z.string().optional(),
});

function parseError(text: string): z.infer<typeof errorBody> {
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : {};
  } catch {
    return {}; // Not JSON: the status says enough.
  }
}

/** Sorts a failed response into an SDK error. */
export function snapchatError(
  status: number,
  text: string,
  retryAfter: string | null,
): ConnectorError {
  const body = parseError(text);
  const said = (body.display_message ?? body.debug_message ?? "").slice(0, 300);
  const message = [body.error_code, said].filter(Boolean).join(", ");
  const summary = `Snapchat ${status}${message ? `: ${message}` : ""}`;
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the member has no role on the ad account; 404: no such ad account, or one they can't see.
  if (status === 403 || status === 404) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  if (status === 400 && body.error_code === "E9001") return new TooLargeError(summary);
  // 400 (a bad field, a range past what Snap keeps) fails the same way each time.
  return new PermanentError(summary);
}

/** The URL for a path and parameters. */
export function apiUrl(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return `${API_BASE}${path}${query ? `?${query}` : ""}`;
}

/** One GET of a full URL, with the token. */
export async function snapchatGet(ctx: CallContext, url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        headers: { Authorization: `Bearer ${ctx.credentials.accessToken}` },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Snapchat request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw snapchatError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Snapchat returned ${res.status} with a body that isn't JSON`);
  }
}

/**
 * Every entity of a paged list: each item is `{ sub_request_status, <entity>: {...} }` under the
 * list's name, and `paging.next_link` is the next page's full URL until Snap sends none. Only a
 * next link on Snap's own API host is followed, so the token never goes anywhere else.
 */
export async function snapchatPages(
  ctx: CallContext,
  path: string,
  list: string,
  entity: string,
  params: Record<string, string> = {},
): Promise<unknown[]> {
  const page = z.object({
    [list]: z.array(z.record(z.string(), z.unknown())).default([]),
    paging: z.object({ next_link: z.string().optional() }).optional(),
  });
  const out: unknown[] = [];
  let url: string | undefined = apiUrl(path, { limit: "1000", ...params });
  while (url) {
    const data = page.parse(await snapchatGet(ctx, url)) as Record<string, unknown> & {
      paging?: { next_link?: string };
    };
    for (const item of data[list] as Record<string, unknown>[]) {
      if (item[entity] !== undefined) out.push(item[entity]);
    }
    const next = data.paging?.next_link;
    url = next && next.startsWith(`${API_BASE}/`) ? next : undefined;
  }
  return out;
}

/** The signed-in member's id, which keys the login. */
export async function memberId(ctx: CallContext): Promise<string> {
  const body = await snapchatGet(ctx, apiUrl("/me"));
  // The reference shows the member bare; the API wraps it in `me`. Either is taken.
  const me = z.object({ id: z.string().min(1) });
  const wrapped = z.object({ me }).safeParse(body);
  return wrapped.success ? wrapped.data.me.id : me.parse(body).id;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** Trades the refresh token for a new access token, keeping a replaced refresh token if Snap sends one. */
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
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Snapchat token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Snapchat token refresh: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new RateLimitedError("Snapchat token refresh was rate limited");
    // 400: a revoked refresh token (the member removed the app). Only signing in again mends it.
    if (res.status === 400) {
      throw new ReauthRequiredError(`Snapchat refused the refresh token (HTTP ${res.status})`);
    }
    // 401 and the rest: the stored app's id or secret is wrong, which reconnecting won't fix.
    throw new PermanentError(`Snapchat token refresh: HTTP ${res.status}`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`Snapchat token refresh returned ${res.status} without a token`);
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
