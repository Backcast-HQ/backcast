// Calls to Microsoft Advertising's REST API (v13) and the Microsoft identity platform, with their
// failures sorted into the SDK's errors so the runner knows whether to retry, move to another
// login, or ask for a reconnect.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v13";
export const CUSTOMER_API = "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13";
export const REPORTING_API = "https://reporting.api.bingads.microsoft.com/Reporting/v13";
/** The `common` tenant: work or school accounts and personal Microsoft accounts both sign in. */
export const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
export const AUTHORIZE_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
/** Microsoft Advertising has one scope, read and write; offline_access brings a refresh token. */
export const SCOPES = ["https://ads.microsoft.com/msads.manage", "offline_access"] as const;

export const credentialsSchema = z.object({
  /** The app (client) the login was granted to; refreshing its access token needs it. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  /** Sent on every Ads API call as `DeveloperToken`. A universal token serves any user. */
  developerToken: z.string().min(1),
  /** Replaced on every refresh: Microsoft rotates it. */
  refreshToken: z.string().min(1),
  /** Lasts about an hour. */
  accessToken: z.string(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Microsoft's 64-bit ids, sent as JSON strings or numbers: kept as digit strings. */
export const longId = z.union([z.string().regex(/^\d+$/), z.int().nonnegative()]).transform(String);

/** Microsoft asks for a minute's wait after CallRateExceeded. */
const CALL_RATE_WAIT_SECONDS = 60;
/** Too many reports at once for the user: a shorter wait, while the earlier ones finish. */
const CONCURRENCY_WAIT_SECONDS = 30;

const fault = z.object({
  TrackingId: z.string().nullish(),
  Type: z.string().nullish(),
  Code: z.union([z.int(), z.string()]).nullish(),
  Message: z.string().nullish(),
  Errors: z
    .array(
      z.object({
        Code: z.union([z.int(), z.string()]).nullish(),
        ErrorCode: z.string().nullish(),
        Message: z.string().nullish(),
      }),
    )
    .nullish(),
  OperationErrors: z
    .array(
      z.object({
        Code: z.union([z.int(), z.string()]).nullish(),
        ErrorCode: z.string().nullish(),
        Message: z.string().nullish(),
      }),
    )
    .nullish(),
});

/** The codes and first message of a fault body, or nothing when the body isn't one. */
export function faultOf(body: string): { codes: number[]; names: string[]; message: string } {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { codes: [], names: [], message: "" };
  }
  const parsed = fault.safeParse(json);
  if (!parsed.success) return { codes: [], names: [], message: "" };
  const errors = [...(parsed.data.Errors ?? []), ...(parsed.data.OperationErrors ?? [])];
  const all = [
    ...errors,
    ...(parsed.data.Code === null || parsed.data.Code === undefined ? [] : [parsed.data]),
  ];
  const codes = all.map((e) => Number(e.Code)).filter((c) => Number.isInteger(c));
  const names = errors.flatMap((e) => (e.ErrorCode ? [e.ErrorCode] : []));
  const message = errors[0]?.Message ?? parsed.data.Message ?? "";
  return { codes, names, message };
}

/**
 * Sorts a failed Microsoft Advertising response into an SDK error, by the codes in its fault body
 * (Microsoft documents no HTTP status per code). Messages carry Microsoft's codes and message,
 * never a request header, so they hold no credentials.
 */
export function microsoftAdsError(status: number, body: string): ConnectorError {
  const { codes, names, message } = faultOf(body);
  const has = (...wanted: number[]) => wanted.some((c) => codes.includes(c));
  const summary =
    `Microsoft Advertising ${status} ${codes.join(", ")} ${names.join(", ")}: ${message.slice(0, 300)}`.replace(
      /\s+/g,
      " ",
    );
  // 109: the access token expired; 105: credentials refused (a revoked grant, a user gone, or a
  // developer token from the wrong environment); 108: the user is marked compromised.
  if (has(105, 108, 109)) return new ReauthRequiredError(summary);
  // 106: the user can't open this account; 1001: the customer requires a work account; 120: a
  // merged login. Another login may still reach the account.
  if (has(106, 120, 1001)) return new AccessDeniedError(summary);
  if (has(117)) return new RateLimitedError(summary, CALL_RATE_WAIT_SECONDS);
  if (has(207)) return new RateLimitedError(summary, CONCURRENCY_WAIT_SECONDS);
  if (status === 429) return new RateLimitedError(summary);
  if (has(0) || status >= 500 || status === 408) return new TransientError(summary);
  if (status === 401) return new ReauthRequiredError(summary);
  if (status === 403) return new AccessDeniedError(summary);
  return new PermanentError(summary);
}

/** The headers every Ads API call takes; Reporting also names the customer and account. */
export function adsHeaders(
  ctx: CallContext,
  account?: { customerId: string; accountId: string },
): Record<string, string> {
  return {
    Authorization: `Bearer ${ctx.credentials.accessToken}`,
    DeveloperToken: ctx.credentials.developerToken,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(account ? { CustomerId: account.customerId, CustomerAccountId: account.accountId } : {}),
  };
}

/** Sends a request, sorting a refusal or a dropped connection into an SDK error. */
export async function send(ctx: CallContext, request: Request): Promise<Response> {
  let res: Response;
  try {
    res = await ctx.http(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Microsoft Advertising request failed: ${(error as Error).message}`);
  }
  if (!res.ok) throw microsoftAdsError(res.status, await res.text());
  return res;
}

/** POSTs JSON to an Ads API operation and returns the JSON answer. */
export async function postJson(
  ctx: CallContext,
  url: string,
  body: unknown,
  account?: { customerId: string; accountId: string },
): Promise<unknown> {
  const res = await send(
    ctx,
    new Request(url, {
      method: "POST",
      headers: adsHeaders(ctx, account),
      body: JSON.stringify(body),
      signal: ctx.signal,
    }),
  );
  const text = await res.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new TransientError(
      `Microsoft Advertising returned ${res.status} with a body that isn't JSON`,
    );
  }
}

const user = z.object({
  User: z.object({ Id: longId }),
});

/** The signed-in Microsoft Advertising user's id (GetUser with no id: the caller). */
export async function currentUserId(ctx: CallContext): Promise<string> {
  return user.parse(await postJson(ctx, `${CUSTOMER_API}/User/Query`, { UserId: null })).User.Id;
}

/** The AdvertiserAccount fields the connector reads. */
export const advertiserAccount = z.object({
  Id: longId,
  Name: z.string().nullish(),
  Number: z.string().nullish(),
  CurrencyCode: z.string().nullish(),
  TimeZone: z.string().nullish(),
  AccountLifeCycleStatus: z.string().nullish(),
  ParentCustomerId: longId.nullish(),
});
export type AdvertiserAccount = z.infer<typeof advertiserAccount>;

/** SearchAccounts' largest page. */
export const ACCOUNTS_PAGE_SIZE = 1000;

/** Every account the user can reach, a page of 1,000 at a time (SearchAccounts by UserId). */
export async function searchAccounts(
  ctx: CallContext,
  userId: string,
): Promise<AdvertiserAccount[]> {
  const out: AdvertiserAccount[] = [];
  for (let index = 0; ; index++) {
    const page =
      z.object({ Accounts: z.array(advertiserAccount).nullish() }).parse(
        await postJson(ctx, `${CUSTOMER_API}/Accounts/Search`, {
          Predicates: [{ Field: "UserId", Operator: "Equals", Value: userId }],
          Ordering: [{ Field: "Id", Order: "Ascending" }],
          PageInfo: { Index: index, Size: ACCOUNTS_PAGE_SIZE },
        }),
      ).Accounts ?? [];
    out.push(...page);
    // Microsoft marks no last page: a short one is it.
    if (page.length < ACCOUNTS_PAGE_SIZE) return out;
  }
}

/** One account (GetAccount). */
export async function getAccount(ctx: CallContext, accountId: string): Promise<AdvertiserAccount> {
  return z
    .object({ Account: advertiserAccount })
    .parse(await postJson(ctx, `${CUSTOMER_API}/Account/Query`, { AccountId: accountId })).Account;
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

/**
 * Trades the refresh token for a new access token, and keeps the new refresh token Microsoft sends
 * with it: each use replaces the last.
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
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          scope: SCOPES.join(" "),
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Microsoft token refresh failed: ${(error as Error).message}`);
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
    if (res.status >= 500 || res.status === 408 || reason === "temporarily_unavailable") {
      throw new TransientError(`Microsoft token refresh: ${reason}`);
    }
    if (res.status === 429) {
      const after = Number(res.headers.get("retry-after"));
      throw new RateLimitedError(
        "Microsoft token refresh was rate limited",
        Number.isFinite(after) && after > 0 ? after : undefined,
      );
    }
    // An expired, revoked or unconsented grant, or one that now needs another sign-in step.
    if (
      reason === "invalid_grant" ||
      reason === "interaction_required" ||
      reason === "consent_required"
    ) {
      throw new ReauthRequiredError(`Microsoft refused the refresh token (${reason})`);
    }
    // invalid_client and the rest: the stored app is wrong, which reconnecting won't fix.
    throw new PermanentError(`Microsoft token refresh: ${reason}`);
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
