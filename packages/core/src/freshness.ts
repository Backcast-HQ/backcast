// Stale-data checks. A client's dashboards are only as current as its slowest stream, so each
// stream is judged on two things: how long since its last successful sync, and how far the days
// that sync covered fall short of the newest complete day the source can have.
//
// Coverage is the newest reporting day the last successful sync read, not the newest day with
// rows: no rows means no data (a paused campaign), not a stale stream.

export type FreshnessStatus = "fresh" | "late" | "stale" | "never_synced";
export type FreshnessReason = "no_successful_sync" | "sync_overdue" | "data_behind";

export interface StreamFreshnessInput {
  /** Stream key, e.g. "google-ads/ad_performance_daily". */
  stream: string;
  /** IANA zone the stream's reporting days are in. */
  timeZone: string;
  /** Days the source needs before a day's numbers exist (Search Console: 3). */
  reportingLagDays: number;
  lastSuccessAt: Date | null;
  /** Newest reporting day (YYYY-MM-DD) the last successful sync covered. */
  syncedThrough: string | null;
}

export interface FreshnessPolicy {
  lateAfterHours: number;
  staleAfterHours: number;
  lateAfterDays: number;
  staleAfterDays: number;
}

/** Syncs run at least daily: a day and a bit is late, three days is stale. */
export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = {
  lateAfterHours: 26,
  staleAfterHours: 72,
  lateAfterDays: 1,
  staleAfterDays: 3,
};

export interface StreamFreshness {
  stream: string;
  status: FreshnessStatus;
  reasons: FreshnessReason[];
  /** The newest complete day the source can have now. */
  expectedThrough: string;
  syncedThrough: string | null;
  daysBehind: number | null;
  hoursSinceSuccess: number | null;
}

export interface ClientFreshness {
  /** The worst stream status. */
  status: FreshnessStatus;
  /** Reports are complete through this day: the oldest coverage across streams. */
  completeThrough: string | null;
  /** Streams ordered worst first. */
  streams: StreamFreshness[];
}

const RANK: Record<FreshnessStatus, number> = { fresh: 0, late: 1, stale: 2, never_synced: 3 };

export function streamFreshness(
  input: StreamFreshnessInput,
  now: Date,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): StreamFreshness {
  const expectedThrough = addDays(localDate(now, input.timeZone), -1 - input.reportingLagDays);
  const base = { stream: input.stream, expectedThrough, syncedThrough: input.syncedThrough };
  if (!input.lastSuccessAt || !input.syncedThrough) {
    return {
      ...base,
      status: "never_synced",
      reasons: ["no_successful_sync"],
      daysBehind: null,
      hoursSinceSuccess: null,
    };
  }

  const hoursSinceSuccess = Math.max(
    0,
    (now.getTime() - input.lastSuccessAt.getTime()) / 3_600_000,
  );
  const daysBehind = Math.max(0, daysBetween(input.syncedThrough, expectedThrough));
  const reasons: FreshnessReason[] = [];
  if (hoursSinceSuccess >= policy.lateAfterHours) reasons.push("sync_overdue");
  if (daysBehind >= policy.lateAfterDays) reasons.push("data_behind");

  const stale = hoursSinceSuccess >= policy.staleAfterHours || daysBehind >= policy.staleAfterDays;
  return {
    ...base,
    status: stale ? "stale" : reasons.length ? "late" : "fresh",
    reasons,
    daysBehind,
    hoursSinceSuccess: Math.round(hoursSinceSuccess * 10) / 10,
  };
}

/** Freshness for one client across all its streams. A client with no streams is never synced. */
export function clientFreshness(
  streams: readonly StreamFreshnessInput[],
  now: Date,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): ClientFreshness {
  const results = streams
    .map((s) => streamFreshness(s, now, policy))
    .sort((a, b) => RANK[b.status] - RANK[a.status] || a.stream.localeCompare(b.stream));
  const covered = results.map((r) => r.syncedThrough).filter((d): d is string => d !== null);
  return {
    status: results[0]?.status ?? "never_synced",
    completeThrough:
      covered.length === results.length && covered.length ? (covered.sort()[0] ?? null) : null,
    streams: results,
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function localDate(instant: Date, timeZone: string): string {
  let format = formatters.get(timeZone);
  if (!format) formatters.set(timeZone, (format = new Intl.DateTimeFormat("en-CA", { timeZone })));
  return format.format(instant);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
