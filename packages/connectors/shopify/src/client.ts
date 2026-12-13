// Calls to a shop's Admin GraphQL API and its OAuth token endpoint, with failures sorted into the
// SDK's errors. Shopify reports a GraphQL rate limit as a 200 with a THROTTLED error, so the
// response body decides as much as the status.

import {
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type UsageReport,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "2026-10";

const shopDomain = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, "a shop's myshopify.com domain");

/**
 * Set by the credential store on the opened credentials of a sign-in that still holds a
 * non-expiring offline token, after it has lent the workspace app's secret. Not a stored field:
 * the store strips it before saving. Refresh then exchanges that token for an expiring pair.
 */
export const EXCHANGE_OFFLINE_TOKEN = "exchangeOfflineToken";

export const credentialsSchema = z.object({
  /** The shop the token belongs to, so a refresh knows where to go. */
  shop: shopDomain,
  accessToken: z.string().min(1),
  /**
   * Expiring offline tokens only (every app created since 2026-12-01): what refreshes the access
   * token, which lasts an hour. Shopify rotates it on every refresh.
   */
  refreshToken: z.string().min(1).optional(),
  /** When the refresh token stops working (90 days after it was issued), as an ISO instant. */
  refreshTokenExpiresAt: z.iso.datetime({ offset: true }).optional(),
  /** The app the token was granted to, as signing in records it, or "pasted". */
  clientId: z.string().min(1).optional(),
  /**
   * When Shopify last refused to exchange this non-expiring sign-in token for an expiring pair, as
   * an ISO instant. The token itself still works, so it's kept; the core waits a day before it
   * asks again.
   */
  offlineExchangeRefusedAt: z.iso.datetime({ offset: true }).optional(),
  /**
   * The app's secret, which a refresh needs. For a sign-in, never stored with the login: the core
   * lends it from the workspace's Shopify app when it opens the credentials, and strips it before
   * saving them. For a pasted Dev Dashboard app's client ID and secret (the client credentials
   * grant, with no refresh token), it's the login's own, stored sealed. Kept last, so credentials
   * parsed here and credentials opened by the core list keys alike.
   */
  clientSecret: z.string().min(1).optional(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const configSchema = z.object({ shop: shopDomain });
export type Config = z.infer<typeof configSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  reportUsage: (usage: UsageReport) => void;
  signal: AbortSignal;
}

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** A throttle wait this short is slept through; a longer one ends the read. */
const MAX_INLINE_WAIT_SECONDS = 30;
const THROTTLE_RETRIES = 3;

const response = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string().optional(),
        extensions: z.object({ code: z.string().optional() }).optional(),
      }),
    )
    .optional(),
  extensions: z
    .object({
      cost: z
        .object({
          requestedQueryCost: z.number().optional(),
          throttleStatus: z
            .object({
              maximumAvailable: z.number().positive(),
              currentlyAvailable: z.number(),
              restoreRate: z.number().positive(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

/** Sorts a failed HTTP response from Shopify into an SDK error. */
export function shopifyHttpError(status: number, retryAfter: string | null): ConnectorError {
  const summary = `Shopify returned ${status}`;
  // 401: the token was revoked or the app uninstalled. 403: it lacks a scope this connector
  // needs for everything it reads. Either way a person must reconnect.
  if (status === 401 || status === 403) return new ReauthRequiredError(summary);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status >= 500) return new TransientError(summary);
  // 402: the shop is frozen for an unpaid bill. 404: it no longer exists. 423: it's locked.
  return new PermanentError(summary);
}

/**
 * Runs one GraphQL query against the shop. Reports the shop's query-cost bucket as usage; on
 * THROTTLED, waits out a short refill and tries again, and gives up to the runner on a long one.
 */
export async function graphql(
  ctx: CallContext,
  shop: string,
  version: string,
  query: string,
  variables: Record<string, unknown> = {},
  sleep: Sleep = realSleep,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await ctx.http(
        new Request(`https://${shop}/admin/api/${version}/graphql.json`, {
          method: "POST",
          headers: {
            "X-Shopify-Access-Token": ctx.credentials.accessToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query, variables }),
          signal: ctx.signal,
        }),
      );
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw new TransientError(`Shopify request failed: ${(error as Error).message}`);
    }
    if (!res.ok) throw shopifyHttpError(res.status, res.headers.get("retry-after"));
    let body: z.infer<typeof response>;
    try {
      body = response.parse(await res.json());
    } catch {
      throw new TransientError("Shopify returned a body that isn't a GraphQL response");
    }
    const cost = body.extensions?.cost;
    const bucket = cost?.throttleStatus;
    if (bucket) {
      const used = 100 * (1 - bucket.currentlyAvailable / bucket.maximumAvailable);
      ctx.reportUsage({ scope: "account", usedPercent: Math.min(100, Math.max(0, used)) });
    }
    const errors = body.errors ?? [];
    if (errors.length === 0) {
      if (body.data === undefined || body.data === null) {
        throw new TransientError("Shopify GraphQL returned no data");
      }
      return body.data;
    }
    const codes = errors.map((e) => e.extensions?.code ?? "");
    const text = errors
      .map((e) => e.message ?? e.extensions?.code ?? "error")
      .join("; ")
      .slice(0, 300);
    if (codes.includes("THROTTLED")) {
      const needed = (cost?.requestedQueryCost ?? 0) - (bucket?.currentlyAvailable ?? 0);
      const wait = bucket ? Math.max(1, Math.ceil(needed / bucket.restoreRate)) : 2;
      if (attempt < THROTTLE_RETRIES && wait <= MAX_INLINE_WAIT_SECONDS) {
        await sleep(wait * 1000, ctx.signal);
        continue;
      }
      throw new RateLimitedError(`Shopify GraphQL throttled: ${text}`, wait);
    }
    if (codes.includes("ACCESS_DENIED")) {
      throw new ShopifyAccessDeniedError(`Shopify denied the query: ${text}`);
    }
    if (codes.includes("INTERNAL_SERVER_ERROR")) throw new TransientError(`Shopify: ${text}`);
    throw new PermanentError(`Shopify GraphQL error: ${text}`);
  }
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
  /** Seconds the new refresh token lasts: 90 days when first issued, possibly less after. */
  refresh_token_expires_in: z.number().positive().optional(),
});

/**
 * Shopify no longer honors the login's grant: its refresh token expired (90 days), was replaced,
 * or was revoked when the store uninstalled the app. A reauth, and also proof the grant is gone,
 * which Shopify's shop/redact erase relies on. Other reauths (no app secret to refresh with) aren't.
 */
export class ShopifyGrantGoneError extends ReauthRequiredError {
  override readonly name: string = "ShopifyGrantGoneError";
}

/**
 * Shopify answered a query with ACCESS_DENIED: the token works, but the app may not read something
 * the query asks for (a missing scope, or protected customer data it wasn't granted). A reauth,
 * told apart from a token Shopify refuses outright.
 */
export class ShopifyAccessDeniedError extends ReauthRequiredError {
  override readonly name: string = "ShopifyAccessDeniedError";
}

/** An expiring offline token as Shopify answers it, read into tokens and expiry instants. */
export function expiringToken(
  answer: unknown,
  now: number,
): {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: string | undefined;
  expiresAt: string;
} | null {
  const body = tokenResponse.safeParse(answer);
  if (!body.success) return null;
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const lasts = body.data.refresh_token_expires_in;
  return {
    accessToken: body.data.access_token,
    refreshToken: body.data.refresh_token,
    refreshTokenExpiresAt: lasts === undefined ? undefined : at(lasts),
    expiresAt: at(body.data.expires_in),
  };
}

/**
 * Shopify won't grant the app a token for the store by its client credentials: the app isn't in
 * the store's Shopify organization, isn't installed on it, or the ID or secret is wrong.
 */
export class ShopifyClientCredentialsError extends ReauthRequiredError {
  override readonly name: string = "ShopifyClientCredentialsError";
}

const clientCredentialsAnswer = z.object({
  access_token: z.string().min(1),
  /** Always 86399 (24 hours), Shopify says; read rather than assumed. */
  expires_in: z.number().positive(),
});

/**
 * The client credentials grant: a Dev Dashboard app installed on a store in its own Shopify
 * organization trades its client ID and secret for an access token that lasts 24 hours. There's
 * no refresh token: the same request again gets the next one. Shopify allows it only for stores in
 * the app's organization.
 */
export async function clientCredentialsToken(
  ctx: Pick<CallContext, "credentials" | "http" | "signal">,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { shop, clientId, clientSecret } = ctx.credentials;
  if (clientId === undefined || clientSecret === undefined) {
    throw new ReauthRequiredError("This Shopify login has no client ID and secret");
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "client_credentials",
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Shopify token request failed: ${(error as Error).message}`);
  }
  if (res.status >= 500 || res.status === 429) {
    throw new TransientError(`Shopify token request returned ${res.status}`);
  }
  if (!res.ok) {
    // shop_not_permitted, application_cannot_be_found, a wrong secret or an uninstalled app.
    throw new ShopifyClientCredentialsError(
      `Shopify refused the app's client credentials for the store (${res.status})`,
    );
  }
  const body = clientCredentialsAnswer.safeParse(await res.json().catch(() => null));
  if (!body.success) throw new TransientError("Shopify's token answer couldn't be read");
  return {
    credentials: { shop, accessToken: body.data.access_token, clientId, clientSecret },
    expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
  };
}

function markedForOfflineExchange(credentials: Credentials): boolean {
  return (credentials as Record<string, unknown>)[EXCHANGE_OFFLINE_TOKEN] === true;
}

/**
 * Trades a non-expiring offline token for an expiring pair. Shopify's migration grant: the stored
 * access token is the subject, and both token types name an offline access token, with
 * `expiring=1`. The old token stops working for Admin API calls once this succeeds, and repeating
 * the same request returns the same pair, so a lost answer is asked for again rather than treated
 * as spent. A refusal is a reauth, not proof the store uninstalled the app.
 */
export async function exchangeOfflineToken(
  ctx: Pick<CallContext, "credentials" | "http" | "signal">,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { shop, accessToken, clientId, clientSecret } = ctx.credentials;
  if (clientId === undefined || clientSecret === undefined || accessToken.length === 0) {
    throw new ReauthRequiredError(
      "This Shopify token can't be exchanged; reconnect the shop for an expiring token",
    );
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: accessToken,
          subject_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
          requested_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
          expiring: "1",
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Shopify token exchange failed: ${(error as Error).message}`);
  }
  if (res.status >= 500 || res.status === 429) {
    throw new TransientError(`Shopify token exchange returned ${res.status}`);
  }
  if (!res.ok) {
    throw new ReauthRequiredError(
      `Shopify wouldn't exchange this token for an expiring one (${res.status}); sign in to the store again`,
    );
  }
  const fresh = expiringToken(await res.json().catch(() => null), now());
  if (fresh === null) {
    // The same request recovers the pair, so this is an outage of the answer, not a dead grant.
    throw new TransientError("Shopify's token exchange answer couldn't be read");
  }
  return {
    credentials: {
      shop,
      accessToken: fresh.accessToken,
      refreshToken: fresh.refreshToken,
      ...(fresh.refreshTokenExpiresAt === undefined
        ? {}
        : { refreshTokenExpiresAt: fresh.refreshTokenExpiresAt }),
      clientId,
      clientSecret,
    },
    expiresAt: fresh.expiresAt,
  };
}

/**
 * The exchange, for a sign-in that still holds a working non-expiring token. A refusal says the
 * token can't be moved yet, not that it stopped working: Shopify only refuses non-expiring tokens
 * themselves later (public apps from 2027-04-01), and a read with a dead one gets its own 401. So a
 * refusal keeps the token as it is, with when it was refused, rather than asking for a sign-in the
 * store doesn't need. An outage or an unreadable answer is retried as before.
 */
async function exchangeOrKeep(
  ctx: Pick<CallContext, "credentials" | "http" | "signal">,
  now: () => number,
): Promise<{ credentials: Credentials; expiresAt: string | null }> {
  try {
    return await exchangeOfflineToken(ctx, now);
  } catch (error) {
    if (!(error instanceof ReauthRequiredError)) throw error;
    // Parsed, which drops the core's mark. Credentials the schema refuses can't be kept as they
    // are: the refusal stands. A read whose token turns out dead gets a 401, and the worker's
    // second read settles it.
    const kept = credentialsSchema.safeParse({
      ...ctx.credentials,
      offlineExchangeRefusedAt: new Date(now()).toISOString(),
    });
    if (!kept.success) throw error;
    return { credentials: kept.data, expiresAt: null };
  }
}

/**
 * Trades an expiring offline token's refresh token for a new pair. Shopify rotates the refresh
 * token on every refresh, so the new one must be saved before the old is used again; the core's
 * lock and save-before-use make that safe. A refresh token Shopify refuses, or one past its own
 * expiry, means the merchant must sign in again. A sign-in that still holds a non-expiring offline
 * token, marked by the credential store, is exchanged instead.
 */
export async function refreshToken(
  ctx: Pick<CallContext, "credentials" | "http" | "signal">,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string | null }> {
  const {
    shop,
    refreshToken: token,
    refreshTokenExpiresAt,
    clientId,
    clientSecret,
  } = ctx.credentials;
  if (token === undefined) {
    // The credential store lent the workspace app's secret for a non-expiring sign-in token.
    if (markedForOfflineExchange(ctx.credentials)) return exchangeOrKeep(ctx, now);
    // A Dev Dashboard app's own client ID and secret, pasted: a new 24-hour token each time.
    if (clientId !== undefined && clientSecret !== undefined) {
      return clientCredentialsToken(ctx, now);
    }
    throw new ReauthRequiredError(
      "This Shopify token can't be refreshed; reconnect the shop for an expiring token",
    );
  }
  if (refreshTokenExpiresAt !== undefined && Date.parse(refreshTokenExpiresAt) <= now()) {
    throw new ShopifyGrantGoneError(
      "Shopify's refresh token expired after 90 days without a sync; sign in to the store again",
    );
  }
  if (clientId === undefined || clientSecret === undefined) {
    throw new ReauthRequiredError(
      "This Shopify login's app isn't in the workspace any more; add it back or sign in again",
    );
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: token,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Shopify token refresh failed: ${(error as Error).message}`);
  }
  if (!res.ok) {
    // The refresh token presented stays usable until its replacement is used, so trying again
    // after an outage spends nothing.
    if (res.status >= 500 || res.status === 429) {
      throw new TransientError(`Shopify token refresh returned ${res.status}`);
    }
    // 401 {"error":"invalid_request"}: the refresh token expired, was replaced or was revoked.
    const answer: unknown = await res.json().catch(() => null);
    const code =
      answer !== null && typeof answer === "object" ? (answer as { error?: unknown }).error : null;
    if (res.status === 401 && code === "invalid_request") {
      throw new ShopifyGrantGoneError(
        "Shopify refused the refresh token; sign in to the store again",
      );
    }
    throw new ReauthRequiredError(`Shopify refused the token refresh (${res.status})`);
  }
  const fresh = expiringToken(await res.json().catch(() => null), now());
  if (fresh === null) {
    // Shopify has spent the old refresh token, and the new one can't be read: only a reconnect
    // brings the login back.
    throw new ReauthRequiredError("Shopify's token refresh answer couldn't be read");
  }
  return {
    credentials: {
      shop,
      accessToken: fresh.accessToken,
      refreshToken: fresh.refreshToken,
      ...(fresh.refreshTokenExpiresAt === undefined
        ? {}
        : { refreshTokenExpiresAt: fresh.refreshTokenExpiresAt }),
      clientId,
      clientSecret,
    },
    expiresAt: fresh.expiresAt,
  };
}
