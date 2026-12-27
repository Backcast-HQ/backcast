// What pages say for days the install's data retention setting removed (ADR 0025): "Removed by
// the data retention setting (N months)" where they would say "No data". Pure, so it's tested
// without a database.
import type { QueryWarning } from "@backcast/core";

export interface Removed {
  months: number;
  /** The first day kept: every day before it was removed. */
  removedBefore: string;
}

/** The semantic layer's own shape of the warning, as pages that call it directly get it. */
type InternalWarning = { code: string; months?: number; removedBefore?: string };

/**
 * The data_retention warning among a query's warnings, in the API's shape or the semantic layer's,
 * or null when there's none.
 */
export function removedByRetention(
  warnings: readonly (QueryWarning | InternalWarning)[],
): Removed | null {
  for (const w of warnings) {
    if (w.code !== "data_retention") continue;
    if ("removed_before" in w) return { months: w.months, removedBefore: w.removed_before };
    const own = w as InternalWarning;
    if (own.months !== undefined && own.removedBefore !== undefined) {
      return { months: own.months, removedBefore: own.removedBefore };
    }
  }
  return null;
}

/** A day in full, year included: "Dec 1, 2025". */
export function dayText(day: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** What to show instead of "No data". */
export function removedLabel(months: number): string {
  return `Removed by the data retention setting (${months} months)`;
}

/** The removed label when a period ending `to` lies entirely before the first kept day. */
export function removedFor(removed: Removed | null, to: string): string | undefined {
  return removed !== null && to < removed.removedBefore ? removedLabel(removed.months) : undefined;
}

/** The removed label for a compared period ending `to`, so it isn't read as the main one. */
export function comparedRemovedFor(removed: Removed | null, to: string): string | undefined {
  return removed !== null && to < removed.removedBefore
    ? `Compared period removed by the data retention setting (${removed.months} months)`
    : undefined;
}

interface Days {
  from: string;
  to: string;
}

const partly = (removed: Removed, days: Days | undefined) =>
  days !== undefined && days.from < removed.removedBefore && days.to >= removed.removedBefore;

/**
 * Said instead of a change when either period is partly removed: a total that counts only the days
 * kept would show a rise or fall that didn't happen. Undefined when the change can be shown.
 */
export function changeCaveat(
  removed: Removed | null,
  main: Days | undefined,
  compared: Days | undefined,
): string | undefined {
  if (removed === null) return undefined;
  const setting = `the data retention setting (${removed.months} months)`;
  if (partly(removed, compared)) return `Compared period partly removed by ${setting}`;
  if (partly(removed, main)) return `Partly removed by ${setting}`;
  return undefined;
}

/** "No data", or why there's none when retention removed the whole period. */
export function emptyLabel(removed: Removed | null, to: string): string {
  return removedFor(removed, to) ?? "No data";
}
