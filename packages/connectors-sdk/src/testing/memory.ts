import { createHmac } from "node:crypto";
import type { CredentialStore, StoredCredentials } from "../credentials.ts";
import type { DateWindow } from "../dates.ts";
import { assertUsageReport } from "../errors.ts";
import type { LandedPickedRow } from "../fields.ts";
import type { PickedDestination } from "../picked.ts";
import { checkLiveIds } from "../plan.ts";
import type { Destination, LiveIdsOutcome } from "../runner.ts";
import type { BaseRow, ConnectorContext, UsageReport } from "../types.ts";

/** An in-memory Destination with the warehouse's delete-and-insert semantics. */
export class MemoryDestination implements Destination {
  readonly #rows = new Map<string, BaseRow[]>();
  // Per connection and stream: the group column, and when each group last landed (a tick).
  readonly #groups = new Map<string, { column: string; landed: Map<string, number> }>();
  readonly #listings = new Map<string, MemoryListing>();
  #tick = 0;

  async countRows(connectionId: string, stream: string, window: DateWindow): Promise<number> {
    return this.rows(connectionId, stream).filter((r) => inWindow(r, window)).length;
  }

  async replaceWindow(connectionId: string, stream: string, window: DateWindow, rows: BaseRow[]) {
    const kept = this.rows(connectionId, stream).filter((r) => !inWindow(r, window));
    this.#rows.set(`${connectionId}\u0000${stream}`, [...kept, ...rows]);
  }

  async replaceGroups(
    connectionId: string,
    stream: string,
    column: string,
    groups: readonly string[],
    rows: BaseRow[],
  ) {
    const replaced = new Set(groups);
    const kept = this.rows(connectionId, stream).filter(
      (r) => !replaced.has(String((r as unknown as Record<string, unknown>)[column])),
    );
    this.#rows.set(`${connectionId}\u0000${stream}`, [...kept, ...rows]);
    const key = `${connectionId}\u0000${stream}`;
    const known = this.#groups.get(key) ?? { column, landed: new Map<string, number>() };
    this.#groups.set(key, known);
    const tick = ++this.#tick;
    for (const g of groupsOf(rows, column)) known.landed.set(g, tick);
  }

  async beginLiveIds(connectionId: string, stream: string): Promise<string> {
    for (const [id, l] of this.#listings) {
      if (l.connectionId === connectionId && l.stream === stream) this.#listings.delete(id);
    }
    const id = `listing-${++this.#tick}`;
    this.#listings.set(id, {
      connectionId,
      stream,
      startedAt: this.#tick,
      ids: new Set(),
      heldReason: null,
      released: false,
    });
    return id;
  }

  async stageLiveIds(listingId: string, ids: readonly string[]): Promise<void> {
    const listing = this.#listing(listingId);
    for (const id of ids) listing.ids.add(id);
  }

  async reconcileLiveIds(
    listingId: string,
    opts: { holdLifted?: boolean } = {},
  ): Promise<LiveIdsOutcome> {
    const listing = this.#listing(listingId);
    if (opts.holdLifted && !(listing.heldReason !== null && listing.released)) {
      throw new Error(`listing ${listingId} is not a released hold`);
    }
    const key = `${listing.connectionId}\u0000${listing.stream}`;
    const known = this.#groups.get(key);
    const held = known
      ? groupsOf(this.rows(listing.connectionId, listing.stream), known.column)
      : [];
    const missing = held.filter(
      (g) => !listing.ids.has(g) && (known?.landed.get(g) ?? 0) < listing.startedAt,
    );
    const counts = { listed: listing.ids.size, heldGroups: held.length };
    if (!opts.holdLifted) {
      const decision = checkLiveIds({
        held: held.length,
        missing: missing.length,
        listed: listing.ids.size,
      });
      if (!decision.safe) {
        listing.heldReason = decision.reason;
        return { held: decision.reason, ...counts, missing: missing.length };
      }
    }
    if (known && missing.length > 0) {
      const gone = new Set(missing);
      this.#rows.set(
        key,
        this.rows(listing.connectionId, listing.stream).filter(
          (r) => !gone.has(String((r as unknown as Record<string, unknown>)[known.column])),
        ),
      );
      for (const g of missing) known.landed.delete(g);
    }
    if (opts.holdLifted) listing.ids.clear();
    else this.#listings.delete(listingId);
    return { held: false, ...counts, deleted: missing.length };
  }

  async abandonLiveIds(listingId: string): Promise<void> {
    this.#listings.delete(listingId);
  }

  /** A listing still staged or held, for tests; undefined once it's done or dropped. */
  listing(listingId: string): Readonly<MemoryListing> | undefined {
    return this.#listings.get(listingId);
  }

  /** Marks a held listing released, as the Health page's action does. */
  release(listingId: string): void {
    const listing = this.#listing(listingId);
    if (listing.heldReason === null) throw new Error(`listing ${listingId} is not held`);
    listing.released = true;
  }

  #listing(listingId: string): MemoryListing {
    const listing = this.#listings.get(listingId);
    if (!listing) throw new Error(`no listing ${listingId}`);
    return listing;
  }

  rows(connectionId: string, stream: string): BaseRow[] {
    return this.#rows.get(`${connectionId}\u0000${stream}`) ?? [];
  }

  /** Every row, sorted, for comparing two runs. */
  snapshot(): string {
    const all = [...this.#rows.entries()].flatMap(([k, rows]) =>
      rows.map((r) => `${k}\u0000${JSON.stringify(r)}`),
    );
    return all.sort().join("\n");
  }
}

interface MemoryListing {
  connectionId: string;
  stream: string;
  startedAt: number;
  ids: Set<string>;
  heldReason: string | null;
  released: boolean;
}

function groupsOf(rows: readonly BaseRow[], column: string): string[] {
  return [...new Set(rows.map((r) => String((r as unknown as Record<string, unknown>)[column])))];
}

/** An in-memory PickedDestination: delete-and-insert per pick and window, as the warehouse does. */
export class MemoryPickedDestination implements PickedDestination {
  readonly #rows = new Map<string, LandedPickedRow[]>();
  /** Every replace, in order, for asserting which picks a run touched. */
  readonly replaced: { window: DateWindow; picks: string[] }[] = [];

  async countPicked(connectionId: string, window: DateWindow, picks: readonly string[]) {
    return this.rows(connectionId).filter((r) => picks.includes(r.pick) && inWindow(r, window))
      .length;
  }

  async replacePicked(
    connectionId: string,
    window: DateWindow,
    picks: readonly string[],
    rows: LandedPickedRow[],
  ) {
    const kept = this.rows(connectionId).filter(
      (r) => !(picks.includes(r.pick) && inWindow(r, window)),
    );
    this.#rows.set(connectionId, [...kept, ...rows]);
    this.replaced.push({ window, picks: [...picks] });
  }

  rows(connectionId: string): LandedPickedRow[] {
    return this.#rows.get(connectionId) ?? [];
  }
}

function inWindow(row: BaseRow, w: DateWindow): boolean {
  return row.date >= w.from && row.date <= w.to;
}

export interface Recording {
  method?: string;
  url: string;
  status?: number;
  headers?: Record<string, string>;
  body: unknown;
}

/**
 * Replays recorded responses by method and exact URL. An unrecorded request fails the test, so a
 * connector can't quietly call something the recordings don't cover. Strip tokens, account ids
 * and client names from recordings before committing them.
 */
export function recordedHttp(
  recordings: readonly Recording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const hit = recordings.find((r) => (r.method ?? "GET") === req.method && r.url === req.url);
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url}`);
    const body = typeof hit.body === "string" ? hit.body : JSON.stringify(hit.body);
    return new Response(body, { status: hit.status ?? 200, headers: hit.headers ?? {} });
  };
}

export interface LogLine {
  message: string;
  fields?: Record<string, unknown>;
}

/**
 * The fixed key a test context pseudonymizes under, so a recorded pseudonym stays the same from
 * run to run. Never a workspace's: the runner derives those from the workspace's data key.
 */
export const TEST_PSEUDONYM_KEY = "backcast:test-pseudonym-key:v1";

/** A context for tests, with logs and usage reports captured for assertions. */
export function testContext<C, K>(opts: {
  config: C;
  credentials: K;
  http: (req: Request) => Promise<Response>;
  connectionId?: string;
  loginId?: string;
  accountTimeZone?: string;
  /** Another key, to stand in for another workspace. */
  pseudonymKey?: string;
}): ConnectorContext<C, K> & { logs: LogLine[]; usage: UsageReport[] } {
  const key = opts.pseudonymKey ?? TEST_PSEUDONYM_KEY;
  const logs: LogLine[] = [];
  const usage: UsageReport[] = [];
  return {
    connectionId: opts.connectionId ?? "conn_test",
    loginId: opts.loginId ?? "login_test",
    config: opts.config,
    credentials: opts.credentials,
    accountTimeZone: opts.accountTimeZone ?? "UTC",
    http: opts.http,
    reportUsage: (report) => {
      assertUsageReport(report);
      usage.push(report);
    },
    log: (message, fields) => logs.push(fields ? { message, fields } : { message }),
    signal: new AbortController().signal,
    pseudonymize: (value) => createHmac("sha256", key).update(value, "utf8").digest("hex"),
    logs,
    usage,
  };
}

/**
 * A credential store for tests, with a real lock: concurrent `withLock` calls on one login
 * run one after another, as the core's advisory lock makes them.
 */
export class MemoryCredentialStore<K> implements CredentialStore<K> {
  readonly saves: StoredCredentials<K>[] = [];
  /** The id each `withLock` call was keyed by: the login's, never the connection's. */
  readonly lockedIds: string[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  constructor(public stored: StoredCredentials<K>) {}

  withLock<T>(
    loginId: string,
    fn: (
      stored: StoredCredentials<K>,
      save: (next: StoredCredentials<K>) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    this.lockedIds.push(loginId);
    const run = this.tail.then(() =>
      fn(this.stored, async (next) => {
        this.stored = next;
        this.saves.push(next);
      }),
    );
    this.tail = run.catch(() => undefined);
    return run;
  }
}
