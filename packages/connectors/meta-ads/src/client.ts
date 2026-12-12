// Calls to Meta's Graph API: the token goes in a header, never the URL; every response's usage
// headers are reported and guarded; failures are sorted into the SDK's errors.

import { createHmac } from "node:crypto";
import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type UsageReport,
  USAGE_CEILING_PERCENT,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v26.0";
export const GRAPH = `https://graph.facebook.com/${API_VERSION}`;

export const credentialsSchema = z.object({
  /** A long-lived user token or a system user token with `ads_read`. */
  accessToken: z.string().min(1),
  /** The Meta app's secret, when the app requires `appsecret_proof` on every call. */
  appSecret: z.string().min(1).optional(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  reportUsage: (usage: UsageReport) => void;
  signal: AbortSignal;
}

/** Usage at or past the ceiling, read from the last response, and when it clears. */
export interface Usage {
  scope: UsageReport["scope"];
  usedPercent: number;
  /** Seconds until Meta says access returns, if it says. */
  regainSeconds?: number;
}

const NOT_A_SHARE = new Set([
  "estimated_time_to_regain_access",
  "reset_time_duration",
  "ads_api_access_tier",
  "type",
]);

function shares(value: unknown): number[] {
  if (typeof value === "number") return Number.isFinite(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(shares);
  if (value && typeof value === "object") {
    // Durations and labels sit beside the shares; only the shares are percentages.
    return Object.entries(value).flatMap(([k, v]) => (NOT_A_SHARE.has(k) ? [] : shares(v)));
  }
  return [];
}

function regainSeconds(value: unknown): number[] {
  if (Array.isArray(value)) return value.flatMap(regainSeconds);
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const found: number[] = [];
  // Business use case usage gives minutes; ad account usage gives seconds.
  const minutes = record.estimated_time_to_regain_access;
  if (typeof minutes === "number" && minutes > 0) found.push(minutes * 60);
  const seconds = record.reset_time_duration;
  if (typeof seconds === "number" && seconds > 0) found.push(seconds);
  for (const [k, v] of Object.entries(record)) {
    if (!NOT_A_SHARE.has(k) && typeof v === "object") found.push(...regainSeconds(v));
  }
  return found;
}

function parseHeader(headers: Pick<Headers, "get">, name: string): unknown {
  const raw = headers.get(name);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The business use case entries that budget these reads. The header covers every ad account
 * under the business and every kind of call. Nearly every call this connector makes is an Insights
 * read, so the `ads_insights` entries are its budget when Meta labels them; the creatives lookup
 * is labelled `ads_management`, and its responses fall back to every entry.
 */
function insightsEntries(json: unknown): unknown[] {
  if (!json || typeof json !== "object") return [];
  const entries = Object.values(json).flatMap((v: unknown) => (Array.isArray(v) ? v : []));
  const typed = entries.filter((e) => (e as { type?: unknown } | null)?.type === "ads_insights");
  return typed.length > 0 ? typed : entries;
}

/**
 * Every budget Meta reports on a response, as the highest share of any limit in each: the app's
 * (`x-app-usage`), the ad account's (`x-ad-account-usage`), the business use case's
 * (`x-business-use-case-usage`) and the Insights edge's own throttle (`x-fb-ads-insights-throttle`,
 * per app and per account). A header that's missing or unreadable says nothing.
 */
export function readUsage(headers: Pick<Headers, "get">): Usage[] {
  const throttle = parseHeader(headers, "x-fb-ads-insights-throttle") as
    { app_id_util_pct?: unknown; acc_id_util_pct?: unknown } | undefined;
  const sources: [UsageReport["scope"], unknown][] = [
    ["app", parseHeader(headers, "x-app-usage")],
    ["app", throttle?.app_id_util_pct],
    ["account", parseHeader(headers, "x-ad-account-usage")],
    ["account", insightsEntries(parseHeader(headers, "x-business-use-case-usage"))],
    ["account", throttle?.acc_id_util_pct],
  ];
  const found: Usage[] = [];
  for (const [scope, json] of sources) {
    const values = shares(json);
    if (values.length === 0) continue;
    const regain = Math.max(0, ...regainSeconds(json));
    found.push({
      scope,
      usedPercent: Math.min(100, Math.max(0, ...values)),
      ...(regain > 0 ? { regainSeconds: Math.ceil(regain) } : {}),
    });
  }
  return found;
}

/** How long a budget seen at the ceiling stays closed when Meta doesn't say. */
const COOL_DOWN_SECONDS = 5 * 60;

/** Budgets last seen at or past the ceiling in this process, and when they may be tried again. */
const hot = new Map<string, { usage: Usage; until: number }>();

/** Forget every budget seen at the ceiling. Tests only. */
export function forgetUsage(): void {
  hot.clear();
}

/**
 * Stops requests before Meta blocks the app. Meta cuts off the whole app for up to an hour at 100%
 * of a budget, for every client at once, so once any budget reaches the SDK's ceiling (85%) no
 * request on it starts until Meta's regain time has passed (or five minutes, if it gave none).
 * What it has seen is kept for the whole process, so a retry, the next window or the other stream
 * doesn't spend the last of a budget another read already found nearly empty.
 */
export class UsageGuard {
  constructor(
    /** The ad account whose budgets this guard watches, or null for calls outside one. */
    readonly account: string | null,
    private readonly now: () => number = Date.now,
  ) {}

  #key(scope: UsageReport["scope"]): string {
    return scope === "app" ? "app" : `account:${this.account ?? ""}`;
  }

  record(usage: readonly Usage[]): void {
    const highest = new Map<string, Usage>();
    for (const u of usage) {
      const key = this.#key(u.scope);
      if ((highest.get(key)?.usedPercent ?? -1) < u.usedPercent) highest.set(key, u);
    }
    for (const [key, u] of highest) {
      if (u.usedPercent < USAGE_CEILING_PERCENT) {
        hot.delete(key);
      } else {
        const wait = u.regainSeconds ?? COOL_DOWN_SECONDS;
        hot.set(key, { usage: u, until: this.now() + wait * 1000 });
      }
    }
  }

  check(): void {
    for (const key of [this.#key("app"), this.#key("account")]) {
      const entry = hot.get(key);
      if (entry === undefined) continue;
      const left = Math.ceil((entry.until - this.now()) / 1000);
      if (left <= 0) {
        hot.delete(key);
        continue;
      }
      throw new RateLimitedError(
        `Meta ${entry.usage.scope} usage at ${Math.round(entry.usage.usedPercent)}%, ` +
          "stopping before Meta blocks the app",
        left,
      );
    }
  }
}

const graphError = z.object({
  error: z.object({
    message: z.string().optional(),
    type: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});

/** Meta's throttle codes: app (4), user (17), page (32), API (613), business use case (80000s). */
const APP_THROTTLE = new Set([4, 32, 613]);
const isBusinessThrottle = (code: number) => code >= 80000 && code <= 80014;

/** Meta asks for less data per page: retry with a smaller page, then as an async report job. */
export class TooMuchDataError extends TransientError {
  override readonly name: string = "TooMuchDataError";
}

/**
 * A wait longer than the runner's longest retry delay (five minutes) is treated as a spent quota:
 * retrying sooner would only hit the block again and keep it going.
 */
const QUOTA_WAIT_SECONDS = 300;

/**
 * Sorts a failed Graph API response into an SDK error. Meta sends throttles as 400 or 403, so the
 * code decides, not the status. Messages carry Meta's code and message, never the token.
 */
export function metaError(
  status: number,
  body: string,
  usage: readonly Usage[] = [],
): ConnectorError {
  let parsed: z.infer<typeof graphError>["error"] = {};
  try {
    const result = graphError.safeParse(JSON.parse(body));
    if (result.success) parsed = result.data.error;
  } catch {
    // Not JSON: sorted by status alone.
  }
  const code = parsed.code ?? -1;
  const subcode = parsed.error_subcode;
  const summary = `Meta ${status} code ${code}${subcode ? `/${subcode}` : ""}: ${(
    parsed.message ?? ""
  ).slice(0, 300)}`;
  const wait = Math.max(0, ...usage.map((u) => u.regainSeconds ?? 0)) || undefined;

  // 190: the token is invalid, expired, or the user changed their password or removed the app.
  if (code === 190 || code === 102 || status === 401) return new ReauthRequiredError(summary);
  if (code === 17) {
    // The user's own limit: another login (another user) still has budget.
    const resetsAt = wait ? new Date(Date.now() + wait * 1000).toISOString() : undefined;
    return new QuotaExhaustedError(summary, resetsAt, "login");
  }
  if (APP_THROTTLE.has(code) || isBusinessThrottle(code) || status === 429) {
    if (wait !== undefined && wait > QUOTA_WAIT_SECONDS) {
      // The app's or the ad account's budget is spent for a while; every login shares both.
      return new QuotaExhaustedError(
        summary,
        new Date(Date.now() + wait * 1000).toISOString(),
        "account",
      );
    }
    return new RateLimitedError(summary, wait);
  }
  if (code === 1 && /reduce the amount of data/i.test(parsed.message ?? "")) {
    return new TooMuchDataError(summary);
  }
  // 200-299 naming ads_read or ads_management: the token lacks the permission it needs for every
  // ad account (the user removed it), so a person must reconnect.
  if (code >= 200 && code <= 299 && /ads_read|ads_management/i.test(parsed.message ?? "")) {
    return new ReauthRequiredError(summary);
  }
  // 100/33: the ad account doesn't exist for this user, or they lost access. 200-299: permissions
  // on this account.
  if ((code === 100 && subcode === 33) || (code >= 200 && code <= 299)) {
    return new AccessDeniedError(summary);
  }
  // 10: the app itself lacks the permission (ads_read not approved): no login fixes that.
  if (code === 10) return new PermanentError(summary);
  if (code === 1 || code === 2 || status >= 500) return new TransientError(summary);
  return new PermanentError(summary);
}

/** The Graph URL for a path and parameters, with `appsecret_proof` when the app needs it. */
export function graphUrl(
  credentials: Credentials,
  path: string,
  params: Record<string, string> = {},
): string {
  const search = new URLSearchParams(params);
  if (credentials.appSecret !== undefined) {
    // A hash of the token, not the token: safe in the URL, and proves the call is from the app.
    search.set(
      "appsecret_proof",
      createHmac("sha256", credentials.appSecret).update(credentials.accessToken).digest("hex"),
    );
  }
  const query = search.toString();
  return `${GRAPH}/${path}${query ? `?${query}` : ""}`;
}

/** One Graph call. Reports usage, records it with the guard, and throws a sorted error. */
export async function graph(
  ctx: CallContext,
  guard: UsageGuard,
  path: string,
  params: Record<string, string> = {},
  method: "GET" | "POST" = "GET",
): Promise<unknown> {
  guard.check();
  let res: Response;
  try {
    res = await ctx.http(
      new Request(graphUrl(ctx.credentials, path, params), {
        method,
        headers: { Authorization: `Bearer ${ctx.credentials.accessToken}` },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Meta request failed: ${(error as Error).message}`);
  }
  const usage = readUsage(res.headers);
  for (const u of usage) {
    const report: UsageReport = { scope: u.scope, usedPercent: u.usedPercent };
    if (u.regainSeconds !== undefined) {
      report.resetsAt = new Date(Date.now() + u.regainSeconds * 1000).toISOString();
    }
    ctx.reportUsage(report);
  }
  guard.record(usage);
  const body = await res.text();
  if (!res.ok) throw metaError(res.status, body, usage);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new TransientError(`Meta returned ${res.status} with a body that isn't JSON`);
  }
}

const page = z.object({
  data: z.array(z.unknown()),
  paging: z
    .object({
      cursors: z.object({ after: z.string().optional() }).optional(),
      next: z.string().optional(),
    })
    .optional(),
});

/**
 * Every item of a paged edge. Pages are followed by their `after` cursor on a URL built here, not
 * by Meta's `next` link, so nothing Meta echoes back into a URL is ever requested.
 */
export async function graphPages(
  ctx: CallContext,
  guard: UsageGuard,
  path: string,
  params: Record<string, string>,
): Promise<unknown[]> {
  const items: unknown[] = [];
  let after: string | undefined;
  do {
    const body = page.parse(await graph(ctx, guard, path, after ? { ...params, after } : params));
    items.push(...body.data);
    after = body.paging?.next ? body.paging.cursors?.after : undefined;
  } while (after);
  return items;
}
