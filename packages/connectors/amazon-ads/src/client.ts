// Calls to the Amazon Ads API and Login with Amazon, with their failures sorted into the SDK's
// errors so the runner knows whether to retry, try another login, or ask for a reconnect.
//
// Amazon serves the Ads API from three regional hosts, and Login with Amazon from three matching
// token hosts. A login remembers the region it was granted in (North America unless said
// otherwise) and refreshes there; profiles are looked for on every host, since one Amazon user can
// hold profiles in several regions.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const REGIONS = {
  NA: {
    api: "https://advertising-api.amazon.com",
    authorize: "https://www.amazon.com/ap/oa",
    token: "https://api.amazon.com/auth/o2/token",
    profile: "https://api.amazon.com/user/profile",
  },
  EU: {
    api: "https://advertising-api-eu.amazon.com",
    authorize: "https://eu.account.amazon.com/ap/oa",
    token: "https://api.amazon.co.uk/auth/o2/token",
    profile: "https://api.amazon.co.uk/user/profile",
  },
  FE: {
    api: "https://advertising-api-fe.amazon.com",
    authorize: "https://apac.account.amazon.com/ap/oa",
    token: "https://api.amazon.co.jp/auth/o2/token",
    profile: "https://api.amazon.co.jp/user/profile",
  },
} as const;
export type Region = keyof typeof REGIONS;
export const REGION_NAMES = Object.keys(REGIONS) as Region[];

/**
 * What a sign-in asks Login with Amazon for: the Ads API's one permission, and the user's id, which
 * keys the login (`amazonUserId`).
 */
export const SCOPES = ["advertising::campaign_management", "profile:user_id"] as const;

export const credentialsSchema = z.object({
  /** The Login with Amazon client the login was granted to; also sent on every Ads API call. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  /** An hour's access token, from the refresh token; empty before the first refresh. */
  accessToken: z.string(),
  /** Where the login was granted: NA (North America), EU (Europe) or FE (Far East). */
  region: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(["NA", "EU", "FE"]))
    .default("NA"),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

const failure = z.object({
  code: z.union([z.string(), z.number()]).optional(),
  details: z.string().optional(),
  detail: z.string().optional(),
  message: z.string().optional(),
});

function parseFailure(body: string): z.infer<typeof failure> {
  try {
    const parsed = failure.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/**
 * Sorts a failed Ads API response into an SDK error. Messages carry Amazon's code and its own
 * words, never a header, so they hold no token.
 */
export function amazonError(status: number, body: string, retryAfter?: string | null) {
  const f = parseFailure(body);
  const said = (f.details ?? f.detail ?? f.message ?? "").slice(0, 300);
  const summary = `Amazon Ads ${status} ${f.code ?? ""}: ${said}`.replace(/\s+/g, " ").trim();
  if (status === 401) return new ReauthRequiredError(summary);
  if (status === 403) return new AccessDeniedError(summary);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary) as ConnectorError;
}

/** The headers every Ads API call carries; the profile scopes a call to one advertiser. */
export function adsHeaders(ctx: CallContext, profileId?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${ctx.credentials.accessToken}`,
    "Amazon-Advertising-API-ClientId": ctx.credentials.clientId,
    ...(profileId ? { "Amazon-Advertising-API-Scope": profileId } : {}),
  };
}

/** One request, with a network failure as a transient error. */
export async function send(ctx: CallContext, request: Request): Promise<Response> {
  try {
    return await ctx.http(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Amazon Ads request failed: ${(error as Error).message}`);
  }
}

/**
 * Amazon writes ids and amounts as bare JSON numbers. An id can pass 2^53, and an amount read
 * through a float isn't exact, so the named fields are turned into strings in the text before it's
 * parsed: no digit is ever lost or rounded.
 */
export function parseExact(text: string, fields: readonly string[]): unknown {
  if (fields.length === 0) return JSON.parse(text);
  const names = fields.map((f) => f.replace(/[^\w]/g, "")).join("|");
  const pattern = new RegExp(
    `"(${names})"(\\s*):(\\s*)(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)`,
    "g",
  );
  return JSON.parse(text.replace(pattern, '"$1"$2:$3"$4"'));
}

/** A JSON answer from the Ads API, with the named numeric fields kept exact. */
export async function adsJson(
  ctx: CallContext,
  request: Request,
  exact: readonly string[] = [],
): Promise<{ status: number; body: unknown }> {
  const res = await send(ctx, request);
  const text = await res.text();
  if (!res.ok) throw amazonError(res.status, text, res.headers.get("retry-after"));
  try {
    return { status: res.status, body: parseExact(text, exact) };
  } catch {
    throw new TransientError(`Amazon Ads returned ${res.status} with a body that isn't JSON`);
  }
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/** Trades the refresh token for an hour's access token, at the login's own region. */
export async function refreshAccessToken(
  ctx: CallContext,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { clientId, clientSecret, refreshToken, region } = ctx.credentials;
  const url = REGIONS[region].token;
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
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
    throw new TransientError(`Login with Amazon refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    let reason = `HTTP ${res.status}`;
    try {
      const parsed = z.object({ error: z.string() }).safeParse(JSON.parse(text));
      if (parsed.success) reason = parsed.data.error;
    } catch {
      // Not JSON: the status says enough.
    }
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Login with Amazon refresh: ${reason}`);
    }
    if (res.status === 429)
      throw new RateLimitedError("Login with Amazon refresh was rate limited");
    if (reason === "invalid_grant") {
      throw new ReauthRequiredError("Login with Amazon refused the refresh token (invalid_grant)");
    }
    // invalid_client and the rest: the stored client is wrong, which reconnecting won't fix.
    throw new PermanentError(`Login with Amazon refresh: ${reason}`);
  }
  const token = tokenResponse.parse(JSON.parse(text));
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? refreshToken,
    },
    expiresAt: new Date(now() + token.expires_in * 1000).toISOString(),
  };
}

/**
 * The Amazon user the login belongs to, from Login with Amazon's profile (the `profile:user_id`
 * scope), with the region it was granted in: a login per region and user.
 */
export async function amazonUserId(ctx: CallContext): Promise<string> {
  const { region, accessToken } = ctx.credentials;
  const res = await send(
    ctx,
    new Request(REGIONS[region].profile, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: ctx.signal,
    }),
  );
  if (res.status === 401) throw new ReauthRequiredError("Login with Amazon refused the token");
  if (res.status >= 500) throw new TransientError(`Login with Amazon profile ${res.status}`);
  if (!res.ok) {
    throw new PermanentError(
      `Login with Amazon profile ${res.status}: the login needs the profile:user_id scope`,
    );
  }
  const body = z.object({ user_id: z.string().min(1) }).parse(await res.json());
  return `${region}:${body.user_id}`;
}
