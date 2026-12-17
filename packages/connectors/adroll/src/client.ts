// Calls to AdRoll's (NextRoll's) APIs. The access token goes in an `Authorization: Bearer` header,
// never the URL. An access token lasts 24 hours; a refresh token lasts a year and is single-use:
// each refresh returns a new one, which the core saves inside the login's lock before anything else
// runs, so a spent token is never kept. The token endpoint takes the app's ID and secret in the
// form body.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_HOST = "https://services.adroll.com";
/** The GraphQL reporting endpoint: every query posts here. */
export const REPORTING_URL = `${API_HOST}/reporting/api/v1/query`;
export const AUTHORIZE_URL = `${API_HOST}/auth/authorize`;
export const TOKEN_URL = `${API_HOST}/auth/token`;
/** AdRoll's only scope: every resource the person can reach. */
export const SCOPE = "all";
/** AdRoll documents access tokens as lasting 24 hours; used when a reply leaves `expires_in` out. */
const ACCESS_TOKEN_SECONDS = 24 * 60 * 60;

export const credentialsSchema = z.object({
  /** The AdRoll app the person signed in to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  /** Single-use: replaced on every refresh. */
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

/**
 * AdRoll's error bodies: `{ has_errors, errors: [{ id, msg }] }` from the reporting API, or the
 * GraphQL form `{ errors: [{ message }] }`. None ever holds a token.
 */
const errorBody = z.object({
  errors: z
    .array(
      z.union([
        z.string(),
        z.object({
          id: z.string().nullish(),
          msg: z.string().nullish(),
          message: z.string().nullish(),
        }),
      ]),
    )
    .nullish(),
  message: z.string().nullish(),
});

/** The first error's words, at most 300 characters; "" when there are none. */
export function errorMessage(body: unknown): string {
  const parsed = errorBody.safeParse(body).data;
  const first = parsed?.errors?.[0];
  const words =
    typeof first === "string"
      ? first
      : first
        ? first.msg
          ? [first.id, first.msg].filter(Boolean).join(", ")
          : first.message
        : parsed?.message;
  return (words ?? "").slice(0, 300);
}

function parseError(text: string): string {
  try {
    return errorMessage(JSON.parse(text));
  } catch {
    return ""; // Not JSON: the status says enough.
  }
}

/** Sorts a failed response into an SDK error. */
export function adrollError(
  status: number,
  text: string,
  retryAfter: string | null,
): ConnectorError {
  const message = parseError(text);
  const summary = `AdRoll ${status}${message ? `: ${message}` : ""}`;
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status === 401) return new ReauthRequiredError(summary);
  // 403: the person can't reach the advertisable; 404: no such advertisable.
  if (status === 403 || status === 404) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

const graphqlReply = z.object({ data: z.unknown().optional() }).loose();

/**
 * One GraphQL query to the reporting API. The app's client ID goes in the URL as `apikey`, as
 * AdRoll's examples send it; it's public, unlike the token, which only goes in the header. A reply
 * with errors and no data fails; errors beside data (one campaign's metrics) are left to the reader.
 */
export async function reportingQuery(
  ctx: CallContext,
  query: string,
  variables: Record<string, unknown>,
): Promise<unknown> {
  const url = new URL(REPORTING_URL);
  url.searchParams.set("apikey", ctx.credentials.clientId);
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ctx.credentials.accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, variables }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`AdRoll request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw adrollError(res.status, text, res.headers.get("retry-after"));
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new TransientError(`AdRoll returned ${res.status} with a body that isn't JSON`);
  }
  const reply = graphqlReply.safeParse(body);
  if (!reply.success || reply.data.data === undefined || reply.data.data === null) {
    const message = errorMessage(body);
    throw new PermanentError(`AdRoll query failed${message ? `: ${message}` : ""}`);
  }
  return reply.data.data;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
});

/** The form body of a token request: AdRoll takes the app's ID and secret in it, not a header. */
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

/**
 * Trades the refresh token for a new access token and the new refresh token AdRoll sends with it.
 * The old refresh token is spent once AdRoll answers, so the caller must save what this returns
 * before using it (the core's `freshCredentials` does, inside the login's lock).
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
    throw new TransientError(`AdRoll token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`AdRoll token refresh: HTTP ${res.status}`);
    }
    if (res.status === 429) throw new RateLimitedError("AdRoll token refresh was rate limited");
    if (/invalid_client/.test(text)) {
      // The stored app's ID or secret is wrong, which signing in again won't fix.
      throw new PermanentError(`AdRoll refused the app's credentials (HTTP ${res.status})`);
    }
    // `invalid_grant` and the rest: the refresh token ran out (a year), was revoked or was already
    // used. Only signing in again mends it.
    throw new ReauthRequiredError(`AdRoll refused the refresh token (HTTP ${res.status})`);
  }
  let token: z.infer<typeof tokenResponse>;
  try {
    token = tokenResponse.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`AdRoll token refresh returned ${res.status} without a token`);
  }
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: token.access_token,
      // AdRoll always sends a new one; keeping the old one if it ever doesn't costs nothing.
      refreshToken: token.refresh_token ?? refreshToken,
    },
    expiresAt: new Date(now() + (token.expires_in ?? ACCESS_TOKEN_SECONDS) * 1000).toISOString(),
  };
}
