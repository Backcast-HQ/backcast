// Optional warehouse data retention (ADR 0025): two install-wide settings, read by the web app,
// the worker and the retention CLI. Unset keeps everything.

/** The fewest months either setting may keep: the current month and the 12-month backfill. */
export const MIN_RETENTION_MONTHS = 13;
/** A hundred years: past it, a limit means keep everything, which is leaving it unset. */
export const MAX_RETENTION_MONTHS = 1200;
/** Year over year needs 24 complete months and the current one: fewer in wh is warned about. */
export const YEAR_OVER_YEAR_MONTHS = 25;

export const RAW_RETENTION_SETTING = "BACKCAST_RAW_RETENTION_MONTHS";
export const WH_RETENTION_SETTING = "BACKCAST_WH_RETENTION_MONTHS";

export interface RetentionSettings {
  /** Months `raw` keeps, or null to keep everything. */
  rawMonths: number | null;
  /** Months `wh` (and `agg`) keep, or null to keep everything. */
  whMonths: number | null;
}

/** A retention setting that isn't a whole number of at least MIN_RETENTION_MONTHS. */
export class RetentionSettingError extends Error {
  override name = "RetentionSettingError";
}

function parseMonths(name: string, value: string | undefined): number | null {
  const text = value?.trim();
  if (text === undefined || text === "") return null;
  if (
    !/^\d+$/.test(text) ||
    Number(text) < MIN_RETENTION_MONTHS ||
    Number(text) > MAX_RETENTION_MONTHS
  ) {
    throw new RetentionSettingError(
      `${name} is "${text}": set it to a whole number of months from ${MIN_RETENTION_MONTHS} to ${MAX_RETENTION_MONTHS}, or leave it unset to keep everything`,
    );
  }
  return Number(text);
}

/** Reads both settings. Throws RetentionSettingError on a value that isn't allowed. */
export function retentionSettings(
  env: Record<string, string | undefined> = process.env,
): RetentionSettings {
  return {
    rawMonths: parseMonths(RAW_RETENTION_SETTING, env[RAW_RETENTION_SETTING]),
    whMonths: parseMonths(WH_RETENTION_SETTING, env[WH_RETENTION_SETTING]),
  };
}

/** Whether either setting is set, so something may be dropped. */
export function retentionOn(settings: RetentionSettings): boolean {
  return settings.rawMonths !== null || settings.whMonths !== null;
}

/** What to warn about at startup: a wh limit too short for year over year. */
export function retentionWarnings(settings: RetentionSettings): string[] {
  if (settings.whMonths === null || settings.whMonths >= YEAR_OVER_YEAR_MONTHS) return [];
  return [
    `${WH_RETENTION_SETTING} is ${settings.whMonths}: year-over-year comparisons need ${YEAR_OVER_YEAR_MONTHS} months (24 complete months and the current one)`,
  ];
}

/**
 * The first day kept by a limit of `months`: the first of the month `months - 1` months before
 * the current one, in UTC. Null keeps everything. Every day before it is past the limit.
 */
export function keptFrom(months: number | null, now: Date = new Date()): string | null {
  if (months === null) return null;
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
  return first.toISOString().slice(0, 10);
}

/** The later of two first-kept days, where null keeps everything. */
const later = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : a > b ? a : b;

/**
 * The first day each kind of load may write (ADR 0025): raw from its own first kept day; wh from
 * its own or raw's, whichever is later, since a wh load clears days and refills them from raw and
 * must never clear a month raw can't refill. Shopify's group loads keep two days more clear of
 * raw's edge, because a line's report day can be a day after its raw day in another zone.
 */
export function loadFloors(
  settings: RetentionSettings,
  now: Date = new Date(),
): { raw: string | null; wh: string | null; whGroups: string | null } {
  const raw = keptFrom(settings.rawMonths, now);
  const wh = keptFrom(settings.whMonths, now);
  const whFloor = later(wh, raw);
  // raw sets the floor when its limit is shorter or the two are equal.
  const rawBinds = raw !== null && whFloor === raw;
  const whGroups =
    rawBinds && raw !== null
      ? later(
          wh,
          new Date(Date.parse(`${raw}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10),
        )
      : whFloor;
  return { raw, wh: whFloor, whGroups };
}
