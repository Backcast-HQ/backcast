// A backfill a person asked for: re-read a range of days, within what each stream allows, through
// the same runSync and restatement guard as every sync (ADR 0002). Pure, so it's tested without a
// database; the sync and the job use it.
import {
  addDays,
  BACKFILL_CHUNK_DAYS,
  daysBetween,
  periodStart,
  type DateWindow,
  type StreamDefinition,
} from "@backcast/connectors-sdk";
import { BACKFILL_MAX_DAYS } from "@backcast/db";

type Planned = Pick<StreamDefinition, "grain" | "reportingLagDays" | "backfillDays">;

export interface RangePlan {
  /** The days of the range this stream reads, aligned to whole periods. */
  window: DateWindow;
  /** The backfillDays that make runSync's backfill stop at the window's first day. */
  backfillDays: number;
  /** The backfilledFrom that makes runSync's backfill start at the window's last day. */
  before: string;
}

/** The first day of the period after the one `day` falls in. */
function nextPeriod(day: string, grain: Planned["grain"]): string {
  if (grain === "week") return addDays(periodStart(day, "week"), 7);
  if (grain === "month") return periodStart(addDays(periodStart(day, "month"), 31), "month");
  return addDays(day, 1);
}

/**
 * What of `range` one stream reads: no further back than its own backfill limit or twelve
 * months, no later than its last reportable day, and whole weeks or months for streams of those
 * grains (a part of a period would store a wrong total). Null when it reads none of it: a
 * snapshot stream (it can't be read for past days), or a range wholly outside its limits.
 */
export function planRange(stream: Planned, today: string, range: DateWindow): RangePlan | null {
  if (stream.grain === "snapshot") return null;
  const grain = stream.grain;
  const end = addDays(today, -stream.reportingLagDays);
  const days = Math.min(stream.backfillDays, BACKFILL_MAX_DAYS);
  const earliest = periodStart(addDays(end, -(days - 1)), grain);
  const from = periodStart(range.from < earliest ? earliest : range.from, grain);
  let to = range.to > end ? end : range.to;
  // A period that ends after the last reportable day isn't complete: leave it to the syncs.
  const next = nextPeriod(to, grain);
  to = addDays(next, -1) <= end ? addDays(next, -1) : addDays(periodStart(to, grain), -1);
  if (from > to) return null;
  return {
    window: { from, to },
    backfillDays: daysBetween(from, end) + 1,
    before: addDays(to, 1),
  };
}

/**
 * The range in pieces a single run reads whole, newest first so the days reports look at land
 * first: one backfill chunk each, which runSync reads in at most two windows even after a piece
 * is widened to whole weeks or months.
 */
export function rangePieces(range: DateWindow, days = BACKFILL_CHUNK_DAYS): DateWindow[] {
  const pieces: DateWindow[] = [];
  for (let to = range.to; to >= range.from;) {
    const from = addDays(to, -(days - 1));
    pieces.push({ from: from < range.from ? range.from : from, to });
    to = addDays(from, -1);
  }
  return pieces;
}
