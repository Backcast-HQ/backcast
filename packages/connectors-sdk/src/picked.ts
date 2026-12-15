// The picked-fields sync (ADR 0044, Decision 3): one path for every connector with `fields`. Each
// pick keeps its own backfill, so a new pick loads its year without re-reading the others, and a
// connection's standard streams are never touched.

import { daysBetween, periodStart, type DateString, type DateWindow } from "./dates.ts";
import { retryDecision } from "./errors.ts";
import {
  landPickedRows,
  readUnits,
  type FieldFamily,
  type FieldPick,
  type LandedPickedRow,
  type LandingNotes,
} from "./fields.ts";
import {
  backfillWindows,
  BACKFILL_CHUNKS_PER_RUN,
  checkRestatement,
  EVERY_HOURS_SLACK_MS,
  incrementalWindow,
  initialStreamState,
  nextState,
} from "./plan.ts";
import type {
  ConnectorContext,
  ConnectorDefinition,
  StreamDefinition,
  StreamState,
} from "./types.ts";

/** Where picked rows land. The warehouse implements it with delete-and-insert per pick. */
export interface PickedDestination {
  /** Rows already held for these picks of the connection in the window. */
  countPicked(connectionId: string, window: DateWindow, picks: readonly string[]): Promise<number>;
  /** Replace these picks' rows in the window with `rows`, atomically. Other picks are untouched. */
  replacePicked(
    connectionId: string,
    window: DateWindow,
    picks: readonly string[],
    rows: LandedPickedRow[],
  ): Promise<void>;
}

/** One pick's own sync state, kept in the picked stream's cursor. */
export interface PickState {
  /** Earliest date loaded for this pick, or null before its first read. */
  from: DateString | null;
  /** When its whole restatement window was last read, for its cadence. */
  lastFullAt: string | null;
}

/** The picked stream's state: the stream's own, and each pick's in its cursor. */
export function pickStates(state: StreamState | null): Record<string, PickState> {
  if (!state?.cursor) return {};
  try {
    const parsed = JSON.parse(state.cursor) as { picks?: Record<string, PickState> };
    return parsed.picks && typeof parsed.picks === "object" ? { ...parsed.picks } : {};
  } catch {
    return {};
  }
}

export interface PickedSyncOptions {
  /** Today in the zone of the families' base streams (they share one, `defineConnector` checks). */
  today: DateString;
  mode: "incremental" | "backfill";
  state: StreamState | null;
  picks: readonly FieldPick[];
  now?: () => string;
  sleep?: (ms: number) => Promise<void>;
  /** Backfill windows read per run, across every pick. Default `BACKFILL_CHUNKS_PER_RUN`. */
  maxChunks?: number;
}

export interface PickedWindowOutcome {
  window: DateWindow;
  picks: string[];
  rows: number;
  held?: string;
}

export interface PickedSyncResult {
  state: StreamState;
  windows: PickedWindowOutcome[];
  /** Field ids the platform no longer has: their picks were skipped and keep their rows. */
  missing: string[];
  notes: LandingNotes;
  error?: unknown;
}

/**
 * The incremental window of a pick starts on the first day of the ISO week and of the month its
 * first day falls in, whichever is earlier, so each period a `distinct` metric lands by that the
 * restatement window touches is read again whole. A week or month row is dated on its period's
 * first day, inside the window it's replaced in, and covers the whole period.
 */
export function pickedWindow(window: DateWindow): DateWindow {
  const week = periodStart(window.from, "week");
  const month = periodStart(window.from, "month");
  return { from: week < month ? week : month, to: window.to };
}

/** Whether a pick's cadence lets an incremental run read it now. */
export function pickDue(pick: FieldPick, state: PickState | undefined, now: string): boolean {
  if (pick.cadenceHours === undefined || !state?.lastFullAt) return true;
  const since = Date.parse(now) - Date.parse(state.lastFullAt);
  return !(since >= 0 && since < pick.cadenceHours * 3_600_000 - EVERY_HOURS_SLACK_MS);
}

/** The standard stream a family re-cuts, whose windows its picks follow. */
function baseOf<C, K>(
  connector: ConnectorDefinition<C, K>,
  family: FieldFamily,
): StreamDefinition<C, K> {
  const stream = connector.streams.find((s) => s.name === family.cutOf);
  if (!stream) throw new Error(`${connector.id} family ${family.id} re-cuts no stream`);
  return stream;
}

interface Planned {
  window: DateWindow;
  picks: FieldPick[];
}

/**
 * The windows this run reads and the picks each covers. Incremental: each family's due picks over
 * its base stream's restatement window. Backfill: picks that share a family and a loaded-from day
 * read together, the least loaded first, newest windows first, `maxChunks` in all.
 */
export function planPicked<C, K>(
  connector: ConnectorDefinition<C, K>,
  opts: Pick<PickedSyncOptions, "today" | "mode" | "picks" | "maxChunks"> & {
    states: Record<string, PickState>;
    now: string;
  },
): Planned[] {
  const families = connector.fields?.families ?? [];
  const planned: Planned[] = [];
  for (const family of families) {
    const picks = opts.picks.filter((p) => p.fields[0]?.family === family.id);
    if (picks.length === 0) continue;
    const base = baseOf(connector, family);
    if (opts.mode === "incremental") {
      const due = picks.filter((p) => pickDue(p, opts.states[p.key], opts.now));
      if (due.length > 0) {
        planned.push({ window: pickedWindow(incrementalWindow(base, opts.today)), picks: due });
      }
      continue;
    }
    const byFrom = new Map<string, FieldPick[]>();
    for (const pick of picks) {
      const from = opts.states[pick.key]?.from ?? null;
      // Not read at all yet: its first incremental run comes before its backfill.
      if (from === null) continue;
      const group = byFrom.get(from);
      if (group) group.push(pick);
      else byFrom.set(from, [pick]);
    }
    for (const [from, group] of byFrom) {
      // Contiguous chunks need no widening: a period's row is read by the chunk holding its first
      // day, whole, even past that chunk's end.
      for (const window of backfillWindows(base, opts.today, { backfilledFrom: from })) {
        planned.push({ window, picks: group });
      }
    }
  }
  if (opts.mode === "incremental") return planned;
  // The least loaded picks first, so a new pick's recent history fills in before older tails.
  planned.sort((a, b) => b.window.to.localeCompare(a.window.to));
  return planned.slice(0, opts.maxChunks ?? BACKFILL_CHUNKS_PER_RUN);
}

/**
 * The stream's state from its picks': loaded back to where its least loaded pick has reached, so
 * the stream shows a backfill still due until every pick has its year.
 */
function streamState(
  base: StreamState | null,
  states: Record<string, PickState>,
  picks: readonly FieldPick[],
): StreamState {
  const kept = Object.fromEntries(
    picks.filter((p) => states[p.key]).map((p) => [p.key, states[p.key] as PickState]),
  );
  const froms = Object.values(kept).map((s) => s.from);
  const backfilledFrom =
    froms.length === 0 || froms.some((f) => f === null)
      ? null
      : (froms as string[]).reduce((a, b) => (a > b ? a : b));
  return {
    ...(base ?? initialStreamState()),
    cursor: JSON.stringify({ picks: kept }),
    backfilledFrom,
  };
}

/**
 * The reference picked-fields sync: plan each pick's windows, read with retries, land the long
 * rows (`landPickedRows`), guard the restatement per pick, write, and advance each pick's own
 * state. A pick whose field the platform no longer has is skipped and keeps its rows.
 */
export async function runPickedSync<C, K>(
  connector: ConnectorDefinition<C, K>,
  ctx: ConnectorContext<C, K>,
  destination: PickedDestination,
  opts: PickedSyncOptions,
): Promise<PickedSyncResult> {
  const support = connector.fields;
  if (!support) throw new Error(`${connector.id} has no fields capability`);
  const now = opts.now ?? (() => new Date().toISOString());
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const states = pickStates(opts.state);
  const notes: LandingNotes = { redacted: 0, cut: 0, capped: [] };
  const missing = new Set<string>();
  const windows: PickedWindowOutcome[] = [];
  let state: StreamState = streamState(opts.state, states, opts.picks);

  const plan = planPicked(connector, { ...opts, states, now: now() });
  for (const { window, picks } of plan) {
    let units;
    try {
      units = readUnits(support.families, picks);
    } catch (error) {
      return fail(state, "failing", error);
    }
    let result;
    for (let attempt = 1; ; attempt++) {
      try {
        result = await support.read(ctx, { window, picks, units });
        break;
      } catch (error) {
        const decision = retryDecision(error, attempt);
        if (!decision.retry) {
          return decision.status === "quota_exhausted"
            ? fail(state, "quota_exhausted", error, decision.notBefore)
            : fail(state, decision.status, error);
        }
        await sleep(decision.delayMs);
      }
    }
    const gone = new Set(result.missing ?? []);
    for (const id of gone) missing.add(id);
    const reading = picks.filter((p) => !p.fields.some((f) => gone.has(f.id)));
    const keys = reading.map((p) => p.key);
    let landed;
    try {
      const asked = units.filter((u) => keys.includes(u.pick));
      landed = landPickedRows(
        asked,
        window,
        result.rows.filter((r) => keys.includes(r.pick)),
        support.dailyCap === undefined ? {} : { cap: support.dailyCap },
      );
    } catch (error) {
      return fail(state, "failing", error);
    }
    notes.redacted += landed.notes.redacted;
    notes.cut += landed.notes.cut;
    notes.capped.push(...landed.notes.capped);
    if (keys.length > 0) {
      const existing = await destination.countPicked(ctx.connectionId, window, keys);
      const decision = checkRestatement({ existingRows: existing, newRows: landed.rows.length });
      if (!decision.safe) {
        windows.push({ window, picks: keys, rows: landed.rows.length, held: decision.reason });
        return { ...fail(state, "failing"), windows };
      }
      await destination.replacePicked(ctx.connectionId, window, keys, landed.rows);
    }
    windows.push({ window, picks: keys, rows: landed.rows.length });
    const at = now();
    for (const pick of reading) {
      const before = states[pick.key] ?? { from: null, lastFullAt: null };
      states[pick.key] = {
        from:
          before.from === null || daysBetween(window.from, before.from) > 0
            ? window.from
            : before.from,
        lastFullAt: opts.mode === "incremental" ? at : before.lastFullAt,
      };
    }
    state = {
      ...streamState(state, states, opts.picks),
      lastSuccessAt: at,
      status: "ok",
      consecutiveFailures: 0,
      notBefore: null,
      lastFullAt: opts.mode === "incremental" ? at : state.lastFullAt,
    };
  }
  // Nothing due is a clean run that read nothing.
  if (plan.length === 0) state = { ...state, lastSuccessAt: now() };
  return { state, windows, missing: [...missing], notes };

  function fail(
    at: StreamState,
    status: "failing" | "reauth_required" | "quota_exhausted",
    error?: unknown,
    notBefore?: string,
  ): PickedSyncResult {
    const failed =
      status === "quota_exhausted"
        ? nextState(at, { ok: false, status, ...(notBefore === undefined ? {} : { notBefore }) })
        : nextState(at, { ok: false, status });
    return {
      state: failed,
      windows,
      missing: [...missing],
      notes,
      ...(error === undefined ? {} : { error }),
    };
  }
}
