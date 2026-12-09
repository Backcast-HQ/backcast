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

export const credentialsSchema = z.object({
  /** The shop the token belongs to, so a refresh knows where to go. */
  shop: shopDomain,
  accessToken: z.string().min(1),
  /** Expiring offline tokens only: what refreshes them, and the app they were granted to. */
  refreshToken: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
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
      throw new ReauthRequiredError(`Shopify denied the query: ${text}`);
    }
    if (codes.includes("INTERNAL_SERVER_ERROR")) throw new TransientError(`Shopify: ${text}`);
    throw new PermanentError(`Shopify GraphQL error: ${text}`);
  }
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
});

/**
 * Trades an expiring offline token's refresh token for a new pair. Shopify rotates the refresh
 * token on every refresh, so the new one must be saved before the old is used again; the core's
 * lock and save-before-use make that safe.
 */
export async function refreshToken(
  ctx: Pick<CallContext, "credentials" | "http" | "signal">,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { shop, refreshToken: token, clientId, clientSecret } = ctx.credentials;
  if (token === undefined || clientId === undefined || clientSecret === undefined) {
    throw new ReauthRequiredError(
      "This Shopify token can't be refreshed; reconnect the shop for an expiring token",
    );
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: token,
        }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Shopify token refresh failed: ${(error as Error).message}`);
  }
  if (!res.ok) {
    if (res.status >= 500 || res.status === 429) {
      throw new TransientError(`Shopify token refresh returned ${res.status}`);
    }
    throw new ReauthRequiredError(`Shopify refused the refresh token (${res.status})`);
  }
  let body: z.infer<typeof tokenResponse>;
  try {
    body = tokenResponse.parse(await res.json());
  } catch {
    // Shopify has spent the old refresh token, and the new one can't be read: only a reconnect
    // brings the login back.
    throw new ReauthRequiredError("Shopify's token refresh answer couldn't be read");
  }
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
    },
    expiresAt: new Date(now() + body.expires_in * 1000).toISOString(),
  };
}
