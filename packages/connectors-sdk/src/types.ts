import type { z } from "zod";
import type { RefreshContext } from "./credentials.ts";
import type { DateString, DateWindow } from "./dates.ts";
import type { FieldSupport } from "./fields.ts";

/**
 * The contract every connector implements. A connector only reads: it declares its
 * streams and returns rows plus new state. The runner plans windows, retries, writes to the
 * warehouse and stores state, so every connector gets the same behavior.
 */
export interface ConnectorDefinition<Config = unknown, Credentials = unknown> {
  /** Stable id, lowercase with dashes: `shopify`, `google-ads`. */
  id: string;
  name: string;
  /** The SDK contract version this connector was written against. */
  sdkVersion: 1;
  /** The platform API version this connector is pinned to, and when the platform retires it. */
  api: ApiVersion;
  /** Non-secret settings chosen when connecting, such as the ad account id. */
  configSchema: z.ZodType<Config>;
  /** Secrets. Stored encrypted, passed to `read`, never logged or sent to the browser. */
  credentialsSchema: z.ZodType<Credentials>;
  rateLimit: RateLimit;
  streams: readonly StreamDefinition<Config, Credentials>[];
  /**
   * Every other dimension and metric the platform offers, for a team to pick (ADR 0044): the
   * account's catalog, which picks can be reported, and a read of what was picked. Optional: a
   * connector without it offers the fields its streams land, as before.
   */
  fields?: FieldSupport<Config, Credentials>;
  /**
   * For expiring tokens: trade the stored credentials for new ones. Return every field, including
   * a rotated refresh token. Throw `ReauthRequiredError` if the platform refuses. The core calls it
   * through `freshCredentials`, which holds the login's lock and saves the result first.
   */
  refresh?(
    ctx: RefreshContext<Credentials>,
  ): Promise<{ credentials: Credentials; expiresAt: string | null }>;
  /** How long before expiry to refresh. Default `REFRESH_MARGIN_SECONDS` (300). */
  refreshMarginSeconds?: number;
  /**
   * When `api.alsoSupported` lets a connection choose its version: the version the config holds,
   * or undefined for the default.
   */
  apiVersionOf?(config: Config): string | undefined;
  /** Every account the credentials reach, so a person picks one when connecting. */
  listAccounts?(ctx: AccountContext<Credentials>): Promise<AccountInfo[]>;
  /**
   * The platform's stable id for the person or business user these credentials belong to (a
   * Google account id, a Meta user id), so adding the same login twice updates it (ADR 0010).
   * Leave it out where the credentials name no person (an API key, a shop token): the core keys
   * those logins by a keyed fingerprint of the credentials instead.
   */
  identityKey?(ctx: AccountContext<Credentials>): Promise<string>;
  /** The configured account's zone and currency, recorded on the connection. */
  describeAccount?(ctx: ConnectorContext<Config, Credentials>): Promise<AccountInfo>;
  /** A cheap call that proves the credentials and config work. */
  check(
    ctx: ConnectorContext<Config, Credentials>,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
}

export interface ApiVersion {
  /** As the platform names it: `v23`, `2026-10`, `v21.0`. */
  version: string;
  /** When the platform stops serving this version, if announced. CI warns 90 days ahead. */
  sunsetsOn: DateString | null;
  /** Where the platform announces versions and sunsets. */
  docsUrl: string;
  /**
   * Older versions a connection may stay on, where the merchant chooses the version (Shopify apps
   * declare one). `version` above is the default and newest. Keep recordings for each and run
   * the contract harness with each in the config; the harness only runs the config it's given.
   */
  alsoSupported?: readonly { version: string; sunsetsOn: DateString | null }[];
}

/** An external account the credentials reach: an ad account, GA4 property, store or site. */
export interface AccountInfo {
  /** The platform's id, as the connection's config stores it. */
  id: string;
  name: string;
  /** IANA zone the platform reports days in, if it has one (Search Console: none). */
  timeZone: string | null;
  /** ISO 4217 code amounts come in, if the account has one. */
  currency: string | null;
  /** The manager or business account it sits under, if any (Google Ads manager accounts). */
  parentId?: string;
}

/** What discovery gets before any connection exists: no config, connection or account zone. */
export type AccountContext<Credentials = unknown> = Pick<
  ConnectorContext<unknown, Credentials>,
  "credentials" | "http" | "log" | "signal" | "reportUsage"
>;

export interface RateLimit {
  /** Requests this connector may make at once for one connection. */
  concurrency: number;
  /** Steady request budget per connection, if the platform documents one. */
  requestsPerMinute?: number;
  /**
   * Who else draws on the platform's own budget, beyond this connection's limits above.
   * `connection` (default): nobody. `account`: every connection to the same external account, as
   * recorded on the connection (a GA4 property's tokens). `app`: every connection through this
   * connector's platform app (Meta blocks the whole app at 100% usage). Usage reports and quota
   * errors refer to this budget.
   */
  sharedBy?: "connection" | "account" | "app";
}

/** How much of a platform budget is used, read from response headers (Meta's usage headers). */
export interface UsageReport {
  /** Which budget: the connection's, the external account's or the whole app's. */
  scope: "connection" | "account" | "app";
  /** 0 to 100, never a fraction. Work on the budget should stop at `USAGE_CEILING_PERCENT`. */
  usedPercent: number;
  /** ISO instant the platform says usage resets, if it says. */
  resetsAt?: string;
}

export interface StreamDefinition<
  Config = unknown,
  Credentials = unknown,
  Row extends BaseRow = BaseRow,
> {
  /** Unique within the connector, snake_case: `ad_performance_daily`, `orders`. */
  name: string;
  /**
   * `day`: rows are already summed per reporting day by the platform (ad insights).
   * `week`, `month`: the platform's own period, for measures that can't be summed from days
   * (weekly reach). Rows are dated on the period's first day (Monday, or the 1st) and are never
   * summed across periods (ADR 0002).
   * `snapshot`: a value as it stands when read (follower count, review total), dated the day read.
   * Not backfilled: the platform can't say what it was before.
   * `record`: one row per thing that happened, with a timestamp (orders), bucketed later.
   */
  grain: StreamGrain;
  /**
   * The zone each row's `date` is a reporting day in: the account's (recorded on the connection),
   * UTC, or a fixed IANA zone the platform always reports in (Search Console: Pacific).
   */
  timeZone: "account" | "utc" | { fixed: string };
  /**
   * The base stream this one re-cuts, when both report the same facts at different grains (GSC
   * device and query, Google Ads campaign and conversion action). A re-cut is never summed with
   * its base, and its measures must be a subset of the base's (ADR 0002). Streams without `cutOf`
   * are disjoint: their facts add up.
   */
  cutOf?: string;
  /** The platform caps rows and folds the tail into an `(other)` row: never a source of totals. */
  capped?: boolean;
  /**
   * The config keys this stream's rows depend on. A config change resets only the streams that
   * read a changed key (ADR 0044). Absent: every key, as before, except the SDK's own `picks`,
   * which no stream reads.
   */
  readsConfig?: readonly string[];
  /** The row columns that are measures (summable or not), as opposed to dimensions. */
  measures?: readonly string[];
  /**
   * Required for `record` streams: the column holding the ISO instant the record happened. The
   * row's `date` is that instant's day in `timeZone`; the warehouse recomputes each record's
   * reporting day from the instant in the brand's zone (ADR 0002).
   */
  timestampColumn?: string;
  /**
   * For `record` streams whose records change after the fact (a return on an old order): the
   * column that groups rows replaced together, such as `orderId`. The read returns every row of
   * each group changed in the window, whatever day those rows fall on, and the load replaces
   * exactly those groups. An empty read then deletes nothing (ADR 0002).
   */
  restateBy?: string;
  /**
   * For a stream with `restateBy` whose platform can list every record it still has (ADR 0041):
   * every so often the runner lists them, and the destination deletes the groups Backcast holds
   * that the platform no longer lists, behind a hold (`checkLiveIds`). The listing must be a
   * superset of what `read` could return; a connector that can't list everything doesn't declare
   * it.
   */
  liveIds?: LiveIds<Config, Credentials>;
  /**
   * A shorter window re-read between full passes, for platforms where re-reading the whole
   * restatement window every run costs too much quota (Meta: 3 days between 28-day passes).
   */
  quickWindowDays?: number;
  /** How often the full window is re-read when `quickWindowDays` is set. Default 24 hours. */
  fullWindowEveryHours?: number;
  /**
   * Run incrementally at most this often, for detail that needn't refresh with every hourly sync
   * (ad groups, search terms, weekly reach). An incremental run skips the stream while its last
   * full pass (`lastFullAt`) is younger than this; backfill chunks still run when due. Every pass
   * of such a stream is full, so it can't have `quickWindowDays`. Absent: every sync.
   */
  everyHours?: number;
  /**
   * Days re-read on every run because the platform keeps revising them. Default 60. Longer needs
   * evidence in a comment (Google Sheets was measured at 90).
   */
  restatementWindowDays: number;
  /** Days the platform's data trails today (Search Console: 3). Default 0. */
  reportingLagDays: number;
  /** History loaded when a connection is new. Default 365. */
  backfillDays: number;
  /** Validates every row before it's written. Must include `date`. */
  rowSchema: z.ZodType<Row>;
  /** Columns that identify a row within one date, so duplicates are caught. */
  key: readonly string[];
  /** Read one window. Called once per planned window; must be safe to repeat. */
  read(ctx: ConnectorContext<Config, Credentials>, request: ReadRequest): Promise<ReadResult<Row>>;
}

/** How a stream lists its live ids (ADR 0041). */
export interface LiveIds<Config = unknown, Credentials = unknown> {
  /** How often to list. At least 24. HubSpot deals: 168 (weekly). */
  everyHours: number;
  /**
   * Every `restateBy` value the platform still has, each at least once, in any order, exactly as
   * the read writes them. Goes through `ctx.http` like `read`. Never log the ids.
   */
  list(ctx: ConnectorContext<Config, Credentials>): AsyncIterable<string>;
}

export type StreamGrain = "day" | "week" | "month" | "snapshot" | "record";

export interface BaseRow {
  date: DateString;
}

export interface ReadRequest {
  window: DateWindow;
  mode: "incremental" | "backfill";
  /** This stream's state from the last successful run, or null on the first. */
  state: StreamState | null;
}

export interface ReadResult<Row extends BaseRow = BaseRow> {
  rows: Row[];
  /** Connector-specific cursor to keep (a page token, an updated_at mark). Opaque to the runner. */
  cursor: string | null;
}

export interface ConnectorContext<Config = unknown, Credentials = unknown> {
  connectionId: string;
  /** The login whose credentials this run uses (ADR 0010). */
  loginId: string;
  config: Config;
  credentials: Credentials;
  /** The account's IANA time zone, as recorded on the connection. */
  accountTimeZone: string;
  /** All network calls go through this, so tests can replay recorded responses. */
  http: (request: Request) => Promise<Response>;
  /** Report platform budget usage so the dispatcher can slow every connection sharing it. */
  reportUsage: (usage: UsageReport) => void;
  /** Structured log. Never pass credentials; values under secret-looking keys are redacted. */
  log: (message: string, fields?: Record<string, unknown>) => void;
  signal: AbortSignal;
  /**
   * A person's id from the platform as a stable pseudonym (ADR 0034): the lowercase hex
   * HMAC-SHA256 of `value` under a key for the workspace, which the connector never sees. The same
   * value gives the same pseudonym in every connection of the workspace, and one that can't be
   * linked to any other workspace's. Emit it in place of the id, never beside it. Pass the platform's
   * full id (a Shopify GID, say) so ids from different platforms don't meet.
   */
  pseudonymize: (value: string) => string;
}

/** Stored per connection and stream by the runner. */
export interface StreamState {
  cursor: string | null;
  /** Earliest date loaded so far, or null before the first backfill chunk. */
  backfilledFrom: DateString | null;
  lastSuccessAt: string | null; // ISO instant
  /**
   * `quota_exhausted` is not a failure: the platform's quota ran out (GA4 daily tokens) and the
   * stream waits for `notBefore`. It doesn't add to `consecutiveFailures`.
   */
  status: "ok" | "failing" | "reauth_required" | "quota_exhausted";
  consecutiveFailures: number;
  /** ISO instant before which the next run shouldn't start, or null. Cleared by a success. */
  notBefore: string | null;
  /** When the full restatement window was last read successfully, or null. */
  lastFullAt: string | null;
  /** When the last live-id listing finished, compared or held (ADR 0041), or null. */
  liveIdsAt: string | null;
  /** When the last live-id listing started, or null. */
  liveIdsTriedAt: string | null;
}
