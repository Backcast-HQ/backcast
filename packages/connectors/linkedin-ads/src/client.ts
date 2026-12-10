// Calls to LinkedIn's versioned Marketing API (`/rest`). Every call names the API version in a
// `LinkedIn-Version` header and Rest.li 2.0 in another; LinkedIn retires each monthly version about
// a year after it ships, and a retired one is a 426 on every call.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "202610";
export const API_BASE = "https://api.linkedin.com/rest";
export const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
/** The signed-in member, by the r_basicprofile scope. Not versioned: it lives under /v2. */
export const ME_URL = "https://api.linkedin.com/v2/me";

export const credentialsSchema = z.object({
  /** The LinkedIn app the login was granted to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  /** Lasts a year from sign-in; LinkedIn doesn't extend it on refresh. */
  refreshToken: z.string().min(1),
  /** Lasts 60 days; refreshed before it runs out. */
  accessToken: z.string(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** LinkedIn's error body: a message and its own code. Neither ever holds a token. */
const errorBody = z.object({
  message: z.string().optional(),
  serviceErrorCode: z.number().optional(),
});

function reason(status: number, text: string): string {
  let message = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) message = parsed.data.message ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return `LinkedIn ${status}${message ? `: ${message.slice(0, 300)}` : ""}`;
}

/** Sorts a failed response into an SDK error. */
export function linkedinError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the member has no role on the account, or the app lacks the Advertising API.
  if (status === 403) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 426 (this API version is retired), 400 (a bad query) and the rest fail the same way each time.
  return new PermanentError(summary);
}

/** `urn:li:sponsoredCampaign:42` -> `42`; null for anything that isn't a URN with an id. */
export function urnId(urn: unknown): string | null {
  if (typeof urn !== "string") return null;
  const match = /^urn:li:[A-Za-z]+:(\d+)$/.exec(urn);
  return match?.[1] ?? null;
}

/**
 * One GET of a `/rest` path. The query is passed as text already encoded, because Rest.li 2.0
 * wants its structure (`List(...)`, `(start:(...))`, the commas) left bare and only the URNs
 * inside it encoded; URLSearchParams would encode the lot and LinkedIn would refuse it.
 */
export async function linkedinGet(ctx: CallContext, path: string, query = ""): Promise<unknown> {
  const url = `${API_BASE}${path}${query ? `?${query}` : ""}`;
  return send(ctx, url, {
    "LinkedIn-Version": API_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
  });
}

async function send(
  ctx: CallContext,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        headers: { Authorization: `Bearer ${ctx.credentials.accessToken}`, ...headers },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`LinkedIn request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw linkedinError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`LinkedIn returned ${res.status} with a body that isn't JSON`);
  }
}

/** The signed-in member's id, which keys the login. */
export async function memberId(ctx: CallContext): Promise<string> {
  const me = z.object({ id: z.string().min(1) }).parse(await send(ctx, ME_URL, {}));
  return me.id;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** Trades the refresh token for a new access token. */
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
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`LinkedIn token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    let code = `HTTP ${res.status}`;
    try {
      const parsed = z.object({ error: z.string() }).safeParse(JSON.parse(text));
      if (parsed.success) code = parsed.data.error;
    } catch {
      // Not JSON.
    }
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`LinkedIn token refresh: ${code}`);
    }
    if (res.status === 429) throw new RateLimitedError("LinkedIn token refresh was rate limited");
    // A refresh token past its year, or revoked: only signing in again mends it. LinkedIn answers
    // that with 400 invalid_request ("invalid, expired or revoked"); every parameter is always
    // sent, so a 400 here is the token. invalid_grant is taken too, as the OAuth spec words it.
    if (code === "invalid_grant" || (res.status === 400 && code === "invalid_request")) {
      throw new ReauthRequiredError(`LinkedIn refused the refresh token (${code})`);
    }
    // invalid_client and the rest: the stored app is wrong, which reconnecting won't fix.
    throw new PermanentError(`LinkedIn token refresh: ${code}`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`LinkedIn token refresh returned ${res.status} without a token`);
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
