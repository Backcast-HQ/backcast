import { addDays, daysBetween, periodStart, type DateString, type DateWindow } from "./dates.ts";
import type { StreamDefinition, StreamState } from "./types.ts";

type Windowed = Pick<
  StreamDefinition,
  "restatementWindowDays" | "reportingLagDays" | "backfillDays"
> &
  Partial<Pick<StreamDefinition, "grain">>;

/**
 * The window every run re-reads: the last `restatementWindowDays` days up to today minus lag. For
 * week and month streams it starts on a period's first day, so whole periods are re-read; a
 * snapshot stream reads only the latest day.
 */
export function incrementalWindow(stream: Windowed, today: DateString): DateWindow {
  const to = addDays(today, -stream.reportingLagDays);
  if (stream.grain === "snapshot") return { from: to, to };
  const from = addDays(to, -(stream.restatementWindowDays - 1));
  return { from: periodStart(from, stream.grain ?? "day"), to };
}

export const DEFAULT_FULL_WINDOW_EVERY_HOURS = 24;

/**
 * Slack on `everyHours`: a run up to this much early still counts as due. The stamp is taken when
 * the read finishes and syncs are dispatched on a fixed interval, so without it a 6-hour stream on
 * an hourly schedule would wait for the seventh hour every time.
 */
export const EVERY_HOURS_SLACK_MS = 30 * 60_000;

/**
 * Whether an incremental run reads this stream now. Only a stream with `everyHours` waits: its
 * every pass is full, so `lastFullAt` is its last successful run. A stream that isn't `ok` (after a
 * failed backfill chunk, say) is always due, so it's retried and its status cleared rather than
 * held for hours. A `lastFullAt` in the future (clock skew, a restored state) doesn't hold it back
 * either.
 */
export function incrementalDue(
  stream: Partial<Pick<StreamDefinition, "everyHours">>,
  state: Pick<StreamState, "lastFullAt" | "status"> | null,
  now: string,
): boolean {
  if (stream.everyHours === undefined || !state?.lastFullAt || state.status !== "ok") return true;
  const since = Date.parse(now) - Date.parse(state.lastFullAt);
  return !(since >= 0 && since < stream.everyHours * 3_600_000 - EVERY_HOURS_SLACK_MS);
}

/**
 * The incremental window for this run: the full restatement window, or the stream's quick window
 * when it has one and a full pass succeeded within `fullWindowEveryHours` of `now`.
 */
export function planIncremental(
  stream: Windowed & Partial<Pick<StreamDefinition, "quickWindowDays" | "fullWindowEveryHours">>,
  today: DateString,
  state: Pick<StreamState, "lastFullAt"> | null,
  now: string,
): { window: DateWindow; full: boolean } {
  const window = incrementalWindow(stream, today);
  const lastFull = state?.lastFullAt ? Date.parse(state.lastFullAt) : Number.NaN;
  const every = (stream.fullWindowEveryHours ?? DEFAULT_FULL_WINDOW_EVERY_HOURS) * 3_600_000;
  const since = Date.parse(now) - lastFull;
  // A lastFullAt in the future (clock skew, a restored state) forces a full pass.
  if (stream.quickWindowDays === undefined || !(since >= 0 && since < every)) {
    return { window, full: true };
  }
  const from = periodStart(
    addDays(window.to, -(stream.quickWindowDays - 1)),
    stream.grain ?? "day",
  );
  return { window: { from, to: window.to }, full: false };
}

export const BACKFILL_CHUNK_DAYS = 30;
export const BACKFILL_CHUNKS_PER_RUN = 3;

/**
 * The next backfill windows, newest first, so recent history fills in first. Picks up from the
 * earliest date already loaded and stops at `backfillDays` before today. Empty when done.
 */
export function backfillWindows(
  stream: Windowed,
  today: DateString,
  state: Pick<StreamState, "backfilledFrom"> | null,
  opts: { chunkDays?: number; maxChunks?: number } = {},
): DateWindow[] {
  if (stream.grain === "snapshot") return [];
  const grain = stream.grain ?? "day";
  const chunkDays = opts.chunkDays ?? BACKFILL_CHUNK_DAYS;
  const maxChunks = opts.maxChunks ?? BACKFILL_CHUNKS_PER_RUN;
  const end = addDays(today, -stream.reportingLagDays);
  const target = periodStart(addDays(end, -(stream.backfillDays - 1)), grain);
  const loadedFrom = state?.backfilledFrom ?? incrementalWindow(stream, today).from;

  const windows: DateWindow[] = [];
  let to = addDays(loadedFrom, -1);
  while (windows.length < maxChunks && daysBetween(target, to) >= 0) {
    const from = periodStart(addDays(to, -(chunkDays - 1)), grain);
    windows.push({ from: daysBetween(target, from) < 0 ? target : from, to });
    to = addDays(from, -1);
  }
  return windows;
}

export const DEFAULT_MAX_DROP_RATIO = 0.5;

export type RestatementDecision = { safe: true } | { safe: false; reason: string };

/**
 * Guard for delete-and-insert (ADR 0002). Replacing a window that
 * holds rows with nothing, or with far fewer rows, is more often a broken read than real data, so
 * the runner holds the write for review instead of committing it.
 */
export function checkRestatement(opts: {
  existingRows: number;
  newRows: number;
  maxDropRatio?: number;
}): RestatementDecision {
  const { existingRows, newRows } = opts;
  const maxDrop = opts.maxDropRatio ?? DEFAULT_MAX_DROP_RATIO;
  if (existingRows === 0 || newRows >= existingRows) return { safe: true };
  if (newRows === 0) {
    return { safe: false, reason: `read returned 0 rows but ${existingRows} exist in the window` };
  }
  const drop = (existingRows - newRows) / existingRows;
  if (drop > maxDrop) {
    return {
      safe: false,
      reason: `rows would fall from ${existingRows} to ${newRows} (${(drop * 100).toFixed(1)}% fewer), over the ${(maxDrop * 100).toFixed(0)}% limit`,
    };
  }
  return { safe: true };
}

/** A stream's state before its first run. */
export function initialStreamState(): StreamState {
  return {
    cursor: null,
    backfilledFrom: null,
    lastSuccessAt: null,
    status: "ok",
    consecutiveFailures: 0,
    notBefore: null,
    lastFullAt: null,
  };
}

/** State after a run. A success resets failures; backfill success extends `backfilledFrom`. */
export function nextState(
  previous: StreamState | null,
  outcome:
    | { ok: true; window: DateWindow; cursor: string | null; at: string; full?: boolean }
    | { ok: false; status: "failing" | "reauth_required" }
    | { ok: false; status: "quota_exhausted"; notBefore?: string },
): StreamState {
  const base: StreamState = previous ?? initialStreamState();
  if (!outcome.ok && outcome.status === "quota_exhausted") {
    return { ...base, status: "quota_exhausted", notBefore: outcome.notBefore ?? null };
  }
  if (!outcome.ok) {
    return {
      ...base,
      status: outcome.status,
      consecutiveFailures: base.consecutiveFailures + 1,
      notBefore: null,
    };
  }
  const from = outcome.window.from;
  return {
    cursor: outcome.cursor,
    backfilledFrom:
      base.backfilledFrom === null || daysBetween(from, base.backfilledFrom) > 0
        ? from
        : base.backfilledFrom,
    lastSuccessAt: outcome.at,
    status: "ok",
    consecutiveFailures: 0,
    notBefore: null,
    lastFullAt: outcome.full ? outcome.at : base.lastFullAt,
  };
}
