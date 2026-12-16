// Calls to the Google Ads REST API and Google's OAuth endpoints, with their failures sorted into
// the SDK's errors so the runner knows whether to retry, move to another login, or ask for a
// reconnect.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v26";
export const API_BASE = `https://googleads.googleapis.com/${API_VERSION}`;
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export const credentialsSchema = z.object({
  /** The OAuth client the login was granted to; needed to refresh its access token. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  accessToken: z.string(),
  // No developer token: Google retired them on 2026-09-09 and ignores the header. API access
  // belongs to the OAuth client's Cloud project. A login saved with one still parses; the schema
  // drops the key, so it's never read or sent.
});
export type Credentials = z.infer<typeof credentialsSchema>;

interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Google's page on Cloud project access levels, linked from the error below. */
export const ACCESS_LEVELS_URL =
  "https://developers.google.com/google-ads/api/docs/api-policy/access-levels";

/**
 * The OAuth client's Google Cloud project has only Test access, so Google refuses it any production
 * account. A setup problem no login, manager or retry fixes: the project needs Explorer, Basic or
 * Standard access. The message says so in words a person can act on.
 */
export class CloudProjectNotApprovedError extends PermanentError {
  override readonly name: string = "CloudProjectNotApprovedError";
  constructor() {
    super(
      `the Google Cloud project that owns this OAuth client has only Test access to the Google Ads API, which can't read production accounts. Give the project Explorer, Basic or Standard access (${ACCESS_LEVELS_URL}), then try again`,
    );
  }
}

/** A retry delay longer than this is a spent daily quota, not a burst limit. */
const QUOTA_DELAY_SECONDS = 3600;

/**
 * The login can't open this customer as itself. Google says USER_PERMISSION_DENIED when the login
 * reaches the account only through a manager, so this is the signal to retry through one.
 */
export class PermissionDeniedError extends AccessDeniedError {
  override readonly name: string = "PermissionDeniedError";
}

const failure = z.object({
  error: z
    .object({
      code: z.number().optional(),
      status: z.string().optional(),
      message: z.string().optional(),
      details: z
        .array(
          z.object({
            errors: z
              .array(
                z.object({
                  errorCode: z.record(z.string(), z.unknown()).optional(),
                  message: z.string().optional(),
                  details: z
                    .object({
                      quotaErrorDetails: z.object({ retryDelay: z.string().optional() }).optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

function parseFailure(body: string) {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return {};
  }
  // searchStream reports an error inside a one-element array; other methods send the object.
  const parsed = failure.safeParse(Array.isArray(json) ? json[0] : json);
  return parsed.success ? (parsed.data.error ?? {}) : {};
}

/**
 * Sorts a failed Google Ads response into an SDK error. Messages carry Google's error codes and
 * its own message, never a request header, so they hold no credentials.
 */
export function googleAdsError(
  status: number,
  body: string,
  now: () => number = Date.now,
): ConnectorError {
  const error = parseFailure(body);
  const errors = (error.details ?? []).flatMap((d) => d.errors ?? []);
  const codes = errors.flatMap((e) =>
    Object.entries(e.errorCode ?? {}).map(([kind, code]) => `${kind}.${String(code)}`),
  );
  const has = (code: string) => codes.includes(code);
  const summary = `Google Ads ${status} ${error.status ?? ""} ${codes.join(", ")}: ${(
    errors[0]?.message ??
    error.message ??
    ""
  ).slice(0, 300)}`.replace(/\s+/g, " ");

  if (
    has("authenticationError.CUSTOMER_NOT_FOUND") ||
    has("authorizationError.CUSTOMER_NOT_ENABLED")
  ) {
    return new PermanentError(summary);
  }
  if (has("authorizationError.CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION")) {
    // v25 and later. Checked before the other authorization errors, which would send asAccount
    // looking for a manager that can't help.
    return new CloudProjectNotApprovedError();
  }
  if (status === 401 || codes.some((c) => c.startsWith("authenticationError."))) {
    return new ReauthRequiredError(summary);
  }
  if (has("authorizationError.USER_PERMISSION_DENIED")) return new PermissionDeniedError(summary);
  if (codes.some((c) => c.startsWith("authorizationError."))) return new AccessDeniedError(summary);
  if (status === 403) {
    // A 403 with no Google Ads error code comes from Google's front door, not the account: the
    // API isn't enabled on the OAuth client's project, say. No other login would fix it.
    return new PermanentError(summary);
  }
  if (status === 429 || codes.some((c) => c.startsWith("quotaError."))) {
    const delay = errors
      .map((e) => e.details?.quotaErrorDetails?.retryDelay)
      .map((d) => (d && /^\d+(\.\d+)?s$/.test(d) ? Math.ceil(Number.parseFloat(d)) : undefined))
      .find((d) => d !== undefined);
    // A long delay, or RESOURCE_EXHAUSTED with none, means the Cloud project's daily operations
    // are spent. Every login through its OAuth client shares them, so no other login would help:
    // the account's quota, in the SDK's terms. Retrying would only spend calls against an empty budget.
    if (delay !== undefined && delay > QUOTA_DELAY_SECONDS) {
      const resetsAt = new Date(now() + delay * 1000).toISOString();
      return new QuotaExhaustedError(summary, resetsAt, "account");
    }
    if (delay === undefined && has("quotaError.RESOURCE_EXHAUSTED")) {
      return new QuotaExhaustedError(summary, undefined, "account");
    }
    return new RateLimitedError(summary, delay);
  }
  if (status >= 500 || error.status === "UNAVAILABLE" || error.status === "DEADLINE_EXCEEDED") {
    return new TransientError(summary);
  }
  return new PermanentError(summary);
}

function adsHeaders(ctx: CallContext, loginCustomerId?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${ctx.credentials.accessToken}`,
    "Content-Type": "application/json",
    ...(loginCustomerId ? { "login-customer-id": loginCustomerId } : {}),
  };
}

async function send(ctx: CallContext, request: Request): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Google Ads request failed: ${(error as Error).message}`);
  }
  const body = await res.text();
  if (!res.ok) throw googleAdsError(res.status, body);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new TransientError(`Google Ads returned ${res.status} with a body that isn't JSON`);
  }
}

const streamBatches = z.array(z.object({ results: z.array(z.unknown()).optional() }));
const searchPage = z.object({
  results: z.array(z.unknown()).optional(),
  nextPageToken: z.string().optional(),
});

/** Every result row of a query, from searchStream's batches. */
export async function searchStream(
  ctx: CallContext,
  customerId: string,
  query: string,
  loginCustomerId: string,
): Promise<unknown[]> {
  const body = await send(
    ctx,
    new Request(`${API_BASE}/customers/${customerId}/googleAds:searchStream`, {
      method: "POST",
      headers: adsHeaders(ctx, loginCustomerId),
      body: JSON.stringify({ query }),
      signal: ctx.signal,
    }),
  );
  return streamBatches.parse(body).flatMap((batch) => batch.results ?? []);
}

/** Every result row of a query through paged search, for small metadata queries. */
export async function search(
  ctx: CallContext,
  customerId: string,
  query: string,
  loginCustomerId: string,
): Promise<unknown[]> {
  const rows: unknown[] = [];
  let pageToken: string | undefined;
  do {
    const page = searchPage.parse(
      await send(
        ctx,
        new Request(`${API_BASE}/customers/${customerId}/googleAds:search`, {
          method: "POST",
          headers: adsHeaders(ctx, loginCustomerId),
          body: JSON.stringify(pageToken ? { query, pageToken } : { query }),
          signal: ctx.signal,
        }),
      ),
    );
    rows.push(...(page.results ?? []));
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return rows;
}

/**
 * Every GoogleAdsField a field query matches (ADR 0044): the API's own catalog of resources,
 * attributes, segments and metrics, with what each is selectable with. It names no customer.
 */
export async function searchFields(ctx: CallContext, query: string): Promise<unknown[]> {
  const rows: unknown[] = [];
  let pageToken: string | undefined;
  do {
    const page = searchPage.parse(
      await send(
        ctx,
        new Request(`${API_BASE}/googleAdsFields:search`, {
          method: "POST",
          headers: adsHeaders(ctx),
          body: JSON.stringify(pageToken ? { query, pageToken } : { query }),
          signal: ctx.signal,
        }),
      ),
    );
    rows.push(...(page.results ?? []));
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return rows;
}

/** The customer ids the login was granted directly, managers among them. */
export async function accessibleCustomers(ctx: CallContext): Promise<string[]> {
  const body = z.object({ resourceNames: z.array(z.string()).optional() }).parse(
    await send(
      ctx,
      new Request(`${API_BASE}/customers:listAccessibleCustomers`, {
        headers: adsHeaders(ctx),
        signal: ctx.signal,
      }),
    ),
  );
  return (body.resourceNames ?? [])
    .map((name) => name.split("/").pop() ?? "")
    .filter((id) => /^\d+$/.test(id));
}

/**
 * The `login-customer-id` that last worked for each login and account in this process. Google needs
 * it to name the account a request's access comes through: the account itself when the login was
 * granted it directly, or a manager above it otherwise.
 */
const workingLogin = new Map<string, string>();

/** Forget remembered login customer ids. Tests only. */
export function forgetLoginCustomerIds(): void {
  workingLogin.clear();
}

/**
 * Runs `call` with a `login-customer-id` that opens the account: the configured manager if there is
 * one, else the one that last worked, else the account itself. When the login reaches the account
 * only through a manager and none is configured, each customer it was granted directly is tried in
 * turn; only a manager above the account can succeed, and the one that does is remembered.
 */
export async function asAccount<T>(
  ctx: CallContext & { loginId: string },
  customerId: string,
  configured: string | undefined,
  call: (loginCustomerId: string) => Promise<T>,
): Promise<T> {
  if (configured) return call(configured);
  const key = `${ctx.loginId}\u0000${customerId}`;
  const first = workingLogin.get(key) ?? customerId;
  try {
    return await call(first);
  } catch (error) {
    // Any refusal, not only USER_PERMISSION_DENIED: a remembered manager may have been unlinked.
    if (!(error instanceof AccessDeniedError)) throw error;
    workingLogin.delete(key);
  }
  const candidates = new Set([customerId, ...(await accessibleCustomers(ctx))]);
  candidates.delete(first);
  for (const candidate of candidates) {
    try {
      const result = await call(candidate);
      if (candidate !== customerId) workingLogin.set(key, candidate);
      return result;
    } catch (error) {
      // A candidate that isn't a manager above the account, or is itself canceled, just doesn't
      // open it; try the next. Reauth, rate limits, outages and a Test-only Cloud project still
      // stop the walk.
      if (error instanceof CloudProjectNotApprovedError) throw error;
      if (!(error instanceof AccessDeniedError || error instanceof PermanentError)) throw error;
    }
  }
  throw new AccessDeniedError(
    `This Google login can't open Google Ads account ${customerId}, directly or through a manager`,
  );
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
    throw new TransientError(`Google token refresh failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    const code = z
      .object({ error: z.string() })
      .safeParse(JSON.parse(text.startsWith("{") ? text : "{}"));
    const reason = code.success ? code.data.error : `HTTP ${res.status}`;
    if (res.status >= 500 || res.status === 408) {
      throw new TransientError(`Google token refresh: ${reason}`);
    }
    if (res.status === 429) {
      const after = Number(res.headers.get("retry-after"));
      throw new RateLimitedError(
        "Google token refresh was rate limited",
        Number.isFinite(after) && after > 0 ? after : undefined,
      );
    }
    if (reason === "invalid_grant") {
      throw new ReauthRequiredError("Google refused the refresh token (invalid_grant)");
    }
    // invalid_client and the rest: the stored OAuth client is wrong, which reconnecting won't fix.
    throw new PermanentError(`Google token refresh: ${reason}`);
  }
  const token = tokenResponse.parse(JSON.parse(text));
  return {
    credentials: {
      ...ctx.credentials,
      accessToken: token.access_token,
      // Google rarely rotates refresh tokens, but keep a new one when it sends it.
      refreshToken: token.refresh_token ?? refreshToken,
    },
    expiresAt: new Date(now() + token.expires_in * 1000).toISOString(),
  };
}

/** The Google account id (OpenID `sub`) the login belongs to. Needs the `openid` scope. */
export async function googleAccountId(ctx: CallContext): Promise<string> {
  const res = await ctx.http(
    new Request(USERINFO_URL, {
      headers: { Authorization: `Bearer ${ctx.credentials.accessToken}` },
      signal: ctx.signal,
    }),
  );
  if (res.status === 401) throw new ReauthRequiredError("Google refused the access token");
  if (res.status >= 500) throw new TransientError(`Google userinfo returned ${res.status}`);
  if (!res.ok) {
    throw new PermanentError(
      `Google userinfo returned ${res.status}: the login needs the openid scope`,
    );
  }
  return z.object({ sub: z.string().min(1) }).parse(await res.json()).sub;
}
