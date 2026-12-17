import { dayIn, periodStart, type DateString, type DateWindow } from "./dates.ts";
import { isInstant, PermanentError, retryDecision } from "./errors.ts";
import { connectionApiVersion } from "./sunset.ts";
import {
  backfillWindows,
  checkRestatement,
  incrementalDue,
  initialStreamState,
  nextState,
  planIncremental,
} from "./plan.ts";
import type {
  BaseRow,
  ConnectorContext,
  ConnectorDefinition,
  StreamDefinition,
  StreamState,
} from "./types.ts";

/** A connector broke the contract: invalid rows, rows outside the window, duplicate keys. */
export class ContractViolationError extends PermanentError {
  override readonly name: string = "ContractViolationError";
}

/** Where a sync writes. The warehouse implements this with delete-and-insert (ADR 0002). */
export interface Destination {
  /** Count of rows already held for this connection, stream and window. */
  countRows(connectionId: string, stream: string, window: DateWindow): Promise<number>;
  /** Replace every row in the window with `rows`, atomically. */
  replaceWindow(
    connectionId: string,
    stream: string,
    window: DateWindow,
    rows: BaseRow[],
  ): Promise<void>;
  /**
   * For streams with `restateBy`: replace every row whose `column` is one of `groups` with
   * `rows`, atomically, whatever day those rows fall on. Other groups are untouched.
   */
  replaceGroups(
    connectionId: string,
    stream: string,
    column: string,
    groups: readonly string[],
    rows: BaseRow[],
  ): Promise<void>;
  /**
   * For streams with `liveIds` (ADR 0041): starts a listing of the stream's live ids, replacing
   * the stream's earlier listings, and returns its id.
   */
  beginLiveIds(connectionId: string, stream: string): Promise<string>;
  /** Stages a batch of listed ids. Repeats are ignored. */
  stageLiveIds(listingId: string, ids: readonly string[]): Promise<void>;
  /**
   * Compares the finished listing with the groups the stream holds and deletes the missing ones,
   * or holds the pass (`checkLiveIds`). `holdLifted` only for a released listing: the guard is
   * skipped. A group landed after the listing started is never deleted.
   */
  reconcileLiveIds(listingId: string, opts?: { holdLifted?: boolean }): Promise<LiveIdsOutcome>;
  /** Drops a listing that didn't finish. Deletes nothing else. */
  abandonLiveIds(listingId: string): Promise<void>;
}

/**
 * What a live-id pass did: `heldGroups` is how many groups the stream held, `listed` how many ids
 * the listing staged. A pass that deleted has `held: false`; a held one, the reason it was held
 * and how many groups it would have deleted.
 */
export type LiveIdsOutcome =
  | { held: false; listed: number; heldGroups: number; deleted: number }
  | { held: string; listed: number; heldGroups: number; missing: number };

export interface SyncOptions {
  today: string;
  mode: "incremental" | "backfill";
  state: StreamState | null;
  now?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export interface WindowOutcome {
  window: DateWindow;
  rows: number;
  /** Set when the restatement check held the write for review. */
  held?: string;
}

export interface SyncResult {
  state: StreamState;
  windows: WindowOutcome[];
  error?: unknown;
}

/**
 * The reference sync loop: plan windows, read each with retries, check rows against the contract,
 * guard the restatement, write, advance state. The worker's runner follows this exactly; the
 * contract harness uses it to exercise connectors.
 */
export async function runSync<C, K>(
  connector: ConnectorDefinition<C, K>,
  streamName: string,
  ctx: ConnectorContext<C, K>,
  destination: Destination,
  opts: SyncOptions,
): Promise<SyncResult> {
  const stream = connector.streams.find((s) => s.name === streamName);
  if (!stream) throw new Error(`${connector.id} has no stream "${streamName}"`);
  const now = opts.now ?? (() => new Date().toISOString());
  try {
    connectionApiVersion(connector, ctx.config);
  } catch (error) {
    const state = nextState(opts.state ?? initialStreamState(), { ok: false, status: "failing" });
    return { state, windows: [], error };
  }
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  // A stream that runs every few hours, not on every sync: not yet due is a clean run that read
  // nothing. It counts as a success, so the connection's last clean sync (which the dispatcher
  // and the Health page go by) isn't held back to the stream's last read; its last full read
  // stays, so it's due on time.
  if (opts.mode === "incremental" && opts.state && !incrementalDue(stream, opts.state, now())) {
    return { state: { ...opts.state, lastSuccessAt: now() }, windows: [] };
  }

  const incremental =
    opts.mode === "incremental" ? planIncremental(stream, opts.today, opts.state, now()) : null;
  const windows = incremental
    ? [incremental.window]
    : backfillWindows(stream, opts.today, opts.state);

  // Nothing to read (a finished backfill, or any backfill of a snapshot) is not a failure.
  if (windows.length === 0) return { state: opts.state ?? initialStreamState(), windows: [] };

  let state = opts.state;
  const outcomes: WindowOutcome[] = [];
  for (const window of windows) {
    let result;
    for (let attempt = 1; ; attempt++) {
      try {
        result = await stream.read(ctx, { window, mode: opts.mode, state });
        break;
      } catch (error) {
        const decision = retryDecision(error, attempt);
        if (!decision.retry) {
          const outcome =
            decision.status === "quota_exhausted" && decision.notBefore !== undefined
              ? { ok: false as const, status: decision.status, notBefore: decision.notBefore }
              : { ok: false as const, status: decision.status };
          return { state: nextState(state, outcome), windows: outcomes, error };
        }
        await sleep(decision.delayMs);
      }
    }

    let rows: BaseRow[];
    try {
      const zone =
        stream.timeZone === "account"
          ? ctx.accountTimeZone
          : stream.timeZone === "utc"
            ? "UTC"
            : stream.timeZone.fixed;
      rows = result.rows.map((row) => validateRow(stream, row, window, opts.today, zone));
      assertUniqueKeys(rows, stream.key);
    } catch (error) {
      // A contract violation is permanent: retrying returns the same bad rows.
      return {
        state: nextState(state, { ok: false, status: "failing" }),
        windows: outcomes,
        error,
      };
    }

    if (stream.restateBy !== undefined) {
      // Only the groups read are replaced, so an empty read deletes nothing: no safety check.
      const column = stream.restateBy;
      const groups = [...new Set(rows.map((r) => groupOf(r, column)))];
      await destination.replaceGroups(ctx.connectionId, stream.name, column, groups, rows);
    } else {
      const existing = await destination.countRows(ctx.connectionId, stream.name, window);
      const decision = checkRestatement({ existingRows: existing, newRows: rows.length });
      if (!decision.safe) {
        outcomes.push({ window, rows: rows.length, held: decision.reason });
        return { state: nextState(state, { ok: false, status: "failing" }), windows: outcomes };
      }
      await destination.replaceWindow(ctx.connectionId, stream.name, window, rows);
    }
    outcomes.push({ window, rows: rows.length });
    state = nextState(state, {
      ok: true,
      window,
      cursor: result.cursor,
      at: now(),
      full: incremental?.full ?? false,
    });
  }
  return { state: state ?? nextState(null, { ok: false, status: "failing" }), windows: outcomes };
}

/** Ids the runner buffers before staging them (ADR 0041). */
export const LIVE_IDS_BATCH = 5000;
const MAX_LIVE_ID_BYTES = 1000;

export interface LiveIdsOptions {
  /** The stream's state after its clean incremental read. */
  state: StreamState;
  now?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export interface LiveIdsResult {
  /** `liveIdsTriedAt` set to the start, and `liveIdsAt` once a listing finished (compared or held). */
  state: StreamState;
  outcome?: LiveIdsOutcome;
  /** Why the listing didn't finish. Nothing was deleted. */
  error?: unknown;
}

/**
 * Lists a stream's live ids and reconciles them (ADR 0041): call it after the stream's clean
 * incremental read and its wh load, when `liveIdsDue`. The ids are staged in batches as they come.
 * Any error (from the platform, a bad id, or the signal) abandons the listing, so nothing is
 * deleted; a retryable one starts a new listing from the start. Listed ids are never logged.
 */
export async function runLiveIds<C, K>(
  connector: ConnectorDefinition<C, K>,
  streamName: string,
  ctx: ConnectorContext<C, K>,
  destination: Destination,
  opts: LiveIdsOptions,
): Promise<LiveIdsResult> {
  const stream = connector.streams.find((s) => s.name === streamName);
  if (!stream) throw new Error(`${connector.id} has no stream "${streamName}"`);
  if (!stream.liveIds) throw new Error(`${connector.id} stream "${streamName}" has no liveIds`);
  const { list } = stream.liveIds;
  const now = opts.now ?? (() => new Date().toISOString());
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const state: StreamState = { ...opts.state, liveIdsTriedAt: now() };
  const bytes = new TextEncoder();

  for (let attempt = 1; ; attempt++) {
    let listingId: string | undefined;
    try {
      ctx.signal.throwIfAborted();
      listingId = await destination.beginLiveIds(ctx.connectionId, stream.name);
      let batch: string[] = [];
      for await (const id of list(ctx)) {
        ctx.signal.throwIfAborted();
        if (typeof id !== "string" || id === "" || bytes.encode(id).length > MAX_LIVE_ID_BYTES) {
          throw new ContractViolationError(
            `${stream.name}: a live id must be a non-empty string of at most ${MAX_LIVE_ID_BYTES} bytes`,
          );
        }
        batch.push(id);
        if (batch.length >= LIVE_IDS_BATCH) {
          await destination.stageLiveIds(listingId, batch);
          batch = [];
        }
      }
      if (batch.length > 0) await destination.stageLiveIds(listingId, batch);
      ctx.signal.throwIfAborted();
      const outcome = await destination.reconcileLiveIds(listingId);
      return { state: { ...state, liveIdsAt: now() }, outcome };
    } catch (error) {
      if (listingId !== undefined) await destination.abandonLiveIds(listingId);
      const decision = retryDecision(error, attempt);
      if (ctx.signal.aborted || !decision.retry) return { state, error };
      await sleep(decision.delayMs);
    }
  }
}

function groupOf(row: BaseRow, column: string): string {
  const value = (row as unknown as Record<string, unknown>)[column];
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  throw new ContractViolationError(`Row has no ${column} to restate it by`);
}

function validateRow(
  stream: StreamDefinition,
  row: unknown,
  window: DateWindow,
  today: DateString,
  zone: string,
): BaseRow {
  const { grain } = stream;
  const parsed = stream.rowSchema.safeParse(row);
  if (!parsed.success)
    throw new ContractViolationError(`Row failed rowSchema: ${String(parsed.error)}`);
  const { date } = parsed.data;
  if (stream.restateBy === undefined) {
    if (date < window.from || date > window.to) {
      throw new ContractViolationError(`Row dated ${date} is outside ${window.from}..${window.to}`);
    }
  } else if (date > today) {
    // A restated group carries all its rows, whatever day they fall on, but none in the future.
    throw new ContractViolationError(`Row dated ${date} is after today, ${today}`);
  }
  if (stream.restateBy !== undefined) groupOf(parsed.data, stream.restateBy);
  if (stream.timestampColumn !== undefined) {
    const at = (parsed.data as unknown as Record<string, unknown>)[stream.timestampColumn];
    if (typeof at !== "string" || !isInstant(at)) {
      throw new ContractViolationError(`${stream.timestampColumn} must be an ISO instant`);
    }
    if (dayIn(at, zone) !== date) {
      throw new ContractViolationError(
        `Row dated ${date} happened on ${dayIn(at, zone)} in ${zone}: date must be that day`,
      );
    }
  }
  if (periodStart(date, grain) !== date) {
    throw new ContractViolationError(`A ${grain} row must be dated on its period's first day`);
  }
  assertNoFloats(parsed.data, "row");
  return parsed.data;
}

/** Any non-integer or unsafe JS number, at any depth, would lose exactness on the way in. */
function assertNoFloats(value: unknown, path: string): void {
  if (typeof value === "number") {
    if (Number.isSafeInteger(value)) return;
    throw new ContractViolationError(
      `${path} is ${value}: use a decimal string for amounts, fractions and integers past 2^53`,
    );
  }
  if (Array.isArray(value)) value.forEach((v, i) => assertNoFloats(v, `${path}[${i}]`));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertNoFloats(v, `${path}.${k}`);
  }
}

function assertUniqueKeys(rows: readonly BaseRow[], key: readonly string[]): void {
  const seen = new Set<string>();
  for (const row of rows) {
    const record = row as unknown as Record<string, unknown>;
    const id = JSON.stringify([row.date, ...key.map((k) => record[k])]);
    if (seen.has(id)) throw new ContractViolationError(`Duplicate row for key ${id}`);
    seen.add(id);
  }
}
