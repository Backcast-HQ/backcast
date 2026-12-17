// Calls to Criteo's Marketing Solutions API. The access token goes in an `Authorization: Bearer`
// header, never the URL. An app's access token lasts 15 minutes; the refresh token from a person's
// consent lasts 6 months, and the token endpoint takes the app's ID and secret in the form body.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/** Criteo's dated API version; each stays supported for about a year after it ships. */
export const API_VERSION = "2026-07";
export const API_HOST = "https://api.criteo.com";
export const API_BASE = `${API_HOST}/${API_VERSION}`;
/** Where a person consents to the app reading their advertisers. Scopes are set on the app. */
export const AUTHORIZE_URL = "https://consent.criteo.com/request";
export const TOKEN_URL = `${API_HOST}/oauth2/token`;

export const credentialsSchema = z.object({
  /** The Criteo app the consent was given to; refreshing its access token needs it. */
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

/** Criteo's error body: `{ errors: [{ code, title, detail }] }`. None ever holds a token. */
const errorBody = z.object({
  errors: z
    .array(
      z.object({
        code: z.string().nullish(),
        title: z.string().nullish(),
        detail: z.string().nullish(),
      }),
    )
    .optional(),
});

function parseError(text: string): string {
  try {
    const first = errorBody.safeParse(JSON.parse(text)).data?.errors?.[0];
    if (!first) return "";
    return [first.code, first.title ?? first.detail].filter(Boolean).join(", ").slice(0, 300);
  } catch {
    return ""; // Not JSON: the status says enough.
  }
}

/** Sorts a failed response into an SDK error. */
export function criteoError(
  status: number,
  text: string,
  retryAfter: string | null,
): ConnectorError {
  const message = parseError(text);
  const summary = `Criteo ${status}${message ? `: ${message}` : ""}`;
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the consent doesn't cover the advertiser; 404: no such advertiser.
  if (status === 403 || status === 404) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 400 and 422 (a bad metric, a range Criteo refuses) fail the same way each time.
  return new PermanentError(summary);
}

/** One call to a path under the API version, with the token; a body makes it a JSON POST. */
export async function criteoCall(ctx: CallContext, path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(`${API_BASE}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${ctx.credentials.accessToken}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Criteo request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw criteoError(res.status, text, res.headers.get("retry-after"));
  try {
    // A JSON report can start with a byte order mark.
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new TransientError(`Criteo returned ${res.status} with a body that isn't JSON`);
  }
}

const advertisers = z.object({
  data: z
    .array(
      z.object({
        id: z.coerce.string().min(1),
        attributes: z.object({ advertiserName: z.string().nullish() }).nullish(),
      }),
    )
    .default([]),
});

/** Every advertiser the consent covers, with its name. */
export async function listAdvertisers(
  ctx: CallContext,
): Promise<{ id: string; name: string | null }[]> {
  const body = advertisers.parse(await criteoCall(ctx, "/advertisers/me"));
  return body.data.map((a) => ({ id: a.id, name: a.attributes?.advertiserName ?? null }));
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** The form body of a token request: Criteo takes the app's ID and secret in it, not a header. */
export function tokenForm(
  clientId: string,
  clientSecret: string,
  grant: Record<string, string>,
): string {
  return new URLSearchParams({
    ...grant,
    client_id: clientId,
    client_secret: clientSecret,
  }).toString();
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
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: tokenForm(clientId, clientSecret, {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Criteo token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Criteo token refresh: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new RateLimitedError("Criteo token refresh was rate limited");
    if (/invalid_client/.test(text)) {
      // The stored app's ID or secret is wrong, which signing in again won't fix.
      throw new PermanentError(`Criteo refused the app's credentials (HTTP ${res.status})`);
    }
    // 400 `invalid_grant` and the rest: the refresh token ran out (6 months) or was revoked (the
    // person changed role or left the organization). Only consenting again mends it.
    throw new ReauthRequiredError(`Criteo refused the refresh token (HTTP ${res.status})`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`Criteo token refresh returned ${res.status} without a token`);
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
