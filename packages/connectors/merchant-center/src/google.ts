// Google OAuth and error handling for the Merchant Center connector: refreshing an access token, the
// login's identity, and turning a Merchant API error into the SDK error the runner acts on.
import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type AccountContext,
  type RefreshContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/**
 * A Google login. The OAuth client travels with the login because refreshing needs it and the
 * refresh hook sees only the credentials; a self-hosted install brings its own client.
 */
export const googleCredentials = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  accessToken: z.string().min(1),
});
export type GoogleCredentials = z.infer<typeof googleCredentials>;

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** Trades the refresh token for a new access token. Google rotates the refresh token rarely. */
export async function refreshGoogleToken(
  ctx: RefreshContext<GoogleCredentials>,
): Promise<{ credentials: GoogleCredentials; expiresAt: string }> {
  const { clientId, clientSecret, refreshToken } = ctx.credentials;
  const res = await ctx.http(
    new Request(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
      signal: ctx.signal,
    }),
  );
  if (!res.ok) {
    const error = await res
      .json()
      .then((body: unknown) => z.object({ error: z.string() }).safeParse(body).data?.error)
      .catch(() => undefined);
    // invalid_grant: the refresh token expired or was revoked, so the person must sign in again.
    if (error === "invalid_grant")
      throw new ReauthRequiredError("Google refused the refresh token");
    const what = `Google token endpoint returned ${res.status}`;
    if (res.status === 429) {
      throw new RateLimitedError(what, retryAfterSeconds(res.headers.get("retry-after")));
    }
    if (res.status === 408 || res.status >= 500) throw new TransientError(what);
    // invalid_client and the like: the OAuth client is misconfigured, not the login.
    throw new PermanentError(`Google token endpoint returned ${res.status} ${error ?? ""}`.trim());
  }
  const body = tokenResponse.parse(await res.json());
  const expiresAt = new Date(Date.now() + body.expires_in * 1000).toISOString();
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? refreshToken,
    },
    expiresAt,
  };
}

/** The Google account id (`sub`) the login belongs to. Needs the `openid` scope. */
export async function googleIdentity(ctx: AccountContext<GoogleCredentials>): Promise<string> {
  const body = await googleJson(ctx, new Request(USERINFO_URL), "Google userinfo");
  return z.object({ sub: z.string().min(1) }).parse(body).sub;
}

const googleError = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
    status: z.string().optional(),
    details: z.array(z.object({ reason: z.string().optional() }).loose()).optional(),
  }),
});

/** Reasons Google gives for a quota or rate limit, sometimes on a 403. */
const RATE_REASONS = [
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "RATE_LIMIT_EXCEEDED",
];

/** Sends an authorized request and returns the parsed JSON, or throws the matching SDK error. */
export async function googleJson(
  ctx: Pick<AccountContext<GoogleCredentials>, "credentials" | "http" | "signal">,
  request: Request,
  what: string,
): Promise<unknown> {
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${ctx.credentials.accessToken}`);
  const res = await ctx.http(new Request(request, { headers, signal: ctx.signal }));
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  throw classifyGoogleError(res.status, text, what, res.headers.get("retry-after"));
}

/** Where Google says to register a Cloud project with a Merchant Center account. */
export const REGISTRATION_URL =
  "https://developers.google.com/merchant/api/guides/quickstart#register_as_a_developer";

/**
 * The OAuth client's Cloud project isn't registered with the Merchant Center account. Google sends
 * it as a 401, which reads like a bad login, but signing in again changes nothing: the project
 * needs a one-time developer registration (ADR 0022). Permanent until someone registers it.
 */
export class UnregisteredProjectError extends PermanentError {
  override readonly name: string = "UnregisteredProjectError";
}

/**
 * Maps a Google API error to an SDK error. A 403 is usually this login lacking access to this
 * account, which must not stop the login for every other brand; only a missing scope means the
 * login itself is unusable. The Merchant API's quotas are per minute, so a 429 is retried.
 */
export function classifyGoogleError(
  status: number,
  body: string,
  what: string,
  retryAfter: string | null = null,
  now: Date = new Date(),
): Error {
  const parsed = googleError.safeParse(safeJson(body)).data?.error;
  const message = parsed?.message ?? "";
  const reasons = (parsed?.details ?? []).map((d) => d.reason ?? "");
  const summary = `${what} returned ${status}${message ? `: ${message.slice(0, 300)}` : ""}`;

  if (/is not registered with the merchant account/i.test(message)) {
    return new UnregisteredProjectError(
      `the OAuth client's Google Cloud project isn't registered with the Merchant API: register it once (${REGISTRATION_URL}), then try again in 5 minutes`,
    );
  }
  if (status === 401) return new ReauthRequiredError(summary);
  const throttled =
    parsed?.status === "RESOURCE_EXHAUSTED" || reasons.some((r) => RATE_REASONS.includes(r));
  if (status === 429 || (status === 403 && throttled)) {
    return new RateLimitedError(summary, retryAfterSeconds(retryAfter, now));
  }
  if (status === 403) {
    if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT"))
      return new ReauthRequiredError(summary);
    if (reasons.includes("SERVICE_DISABLED") || /has not been used in project/i.test(message))
      return new PermanentError(summary);
    return new AccessDeniedError(summary);
  }
  if (status === 404) return new AccessDeniedError(summary);
  if (status === 408 || status >= 500) return new TransientError(summary);
  return new PermanentError(summary);
}

/** Retry-After as seconds: a count of seconds or an HTTP date. Undefined when missing or bad. */
export function retryAfterSeconds(
  header: string | null,
  now: Date = new Date(),
): number | undefined {
  const value = header?.trim() ?? "";
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  if (value === "" || Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now.getTime()) / 1000));
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
