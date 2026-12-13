// Optional warehouse data retention (ADR 0025): a daily job drops the monthly partitions of raw,
// and of wh with agg, that are entirely past their limits. It holds the retention lock alone while
// it drops, and syncs hold it shared while they write, so it never drops a month being written.
import { retentionOn, type RetentionSettings } from "@backcast/core";
import {
  jobs,
  retentionCutoffs,
  workJob,
  type AdvisoryLock,
  type HeldLock,
  type ExpiredPartition,
  type RetentionCutoffs,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at a quiet hour in UTC, apart from the other sweeps. */
export const RETENTION_CRON = "41 3 * * *";
/**
 * How long, in all, the job tries for the lock without waiting in line while syncs hold it. A
 * sync that starts meanwhile never queues behind it.
 */
export const RETENTION_POLL_BUDGET_MS = 20 * 60_000;
/**
 * After that, how long it waits in line for the lock, so syncs that never all stop at once can't
 * keep it out: as long as a sync's pg-boss expiry (30 minutes; its own deadline is 25, and a load
 * running then finishes first), so it gets the lock once the syncs running now end. Syncs that
 * start meanwhile wait behind it, and fail after SYNC_RETENTION_WAIT_MS.
 */
export const RETENTION_LOCK_WAIT_MS = 30 * 60_000;
/** How often the job tries for the lock while syncs hold it. */
export const RETENTION_POLL_MS = 15_000;
/**
 * How long a sync waits for the job: only while the job drops a round of months, seconds plus two
 * for each table a long read blocks. It counts inside the sync's own deadline.
 */
export const SYNC_RETENTION_WAIT_MS = 2 * 60_000;
/** The job's pg-boss expiry: its tries and wait for the lock, its waits between rounds, the rounds. */
export const RETENTION_EXPIRE_SECONDS = 75 * 60;

export interface RetentionDeps {
  settings: RetentionSettings;
  /** Runs as backcast_system: only it may run drop_expired_partition. */
  system: Pick<SystemDatabase, "expiredPartitions" | "dropExpiredPartition">;
  /** The retention lock, exclusive (RETENTION_LOCK_KEY), waiting RETENTION_LOCK_WAIT_MS at most. */
  lock: Pick<AdvisoryLock, "tryRun" | "run">;
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
    error: (msg: string, fields?: Record<string, unknown>) => void;
  };
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** The job's signal: pg-boss aborts it when the job expires or the worker stops. */
  signal?: AbortSignal;
}

/**
 * Waits between rounds when a drop couldn't get its table lock within two seconds
 * (lock_not_available): a long read on the table holds it. The job lets go of the retention lock
 * while it waits, so syncs never wait on a blocked drop. After these, the month waits for the next
 * run.
 */
export const DROP_RETRY_MS = [5_000, 30_000, 120_000];

const lockBusy = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "55P03";

export interface RetentionOutcome {
  dropped: number;
  failed: number;
}

/**
 * At most this many drops a turn under the lock: the first run on an install with years of data
 * could otherwise hold it, and syncs, for minutes. Between turns it lets go and takes it again.
 */
export const DROPS_PER_TURN = 20;

/**
 * Drops every partition past its limit, one at a time, logging each, DROPS_PER_TURN a turn under
 * the lock. A partition the function refuses is logged and left for the next run; the others still
 * go. A table a read holds is set aside with all its months, and tried again after a wait, with
 * the lock let go meanwhile.
 */
export async function runRetention(deps: RetentionDeps): Promise<RetentionOutcome> {
  if (!retentionOn(deps.settings)) return { dropped: 0, failed: 0 };
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let dropped = 0;
  let failed = 0;
  let cutoffs: RetentionCutoffs | undefined;
  /** Months to drop this pass, and months a long read held, for the next. Null before listing. */
  let todo: ExpiredPartition[] | null = null;
  let setAside: ExpiredPartition[] = [];
  let polled = 0;
  // Each turn takes the lock when no sync holds it, trying every RETENTION_POLL_MS, for
  // RETENTION_POLL_BUDGET_MS in all across the run. If syncs never let go, the first turn then
  // waits in line for it (failing the job after RETENTION_LOCK_WAIT_MS, for pg-boss to try
  // again); a later turn leaves what's left for the next run instead.
  const holding = async <T>(
    first: boolean,
    fn: (lock: HeldLock) => Promise<T>,
  ): Promise<T | null> => {
    for (;;) {
      deps.signal?.throwIfAborted();
      const got = await deps.lock.tryRun(fn);
      if (got.ran) return got.value;
      if (polled >= RETENTION_POLL_BUDGET_MS) break;
      polled += RETENTION_POLL_MS;
      await sleep(RETENTION_POLL_MS);
    }
    if (!first) return null;
    deps.log.info("syncs keep the warehouse busy; data retention is waiting in line for it");
    return deps.lock.run(fn);
  };
  const turn = async (held: HeldLock) => {
    // Cutoffs are worked out under the lock, so a sync that started before can't straddle them.
    // Later turns keep them: a month expired then is still expired.
    cutoffs ??= retentionCutoffs(deps.settings, deps.now?.());
    todo ??= [...(await deps.system.expiredPartitions(cutoffs))];
    for (let n = 0; n < DROPS_PER_TURN; n++) {
      const p = todo.shift();
      if (!p) break;
      // Postgres lets go of a session's locks when its connection ends: stop rather than drop a
      // month a sync might now be writing.
      if (!held.held) throw new Error("the retention lock's connection was lost");
      // Stopped or expired: pg-boss may already be running it again.
      deps.signal?.throwIfAborted();
      try {
        const done = await deps.system.dropExpiredPartition(p.partition, p.cutoff);
        dropped++;
        deps.log.info("warehouse month dropped by retention", {
          partition: p.partition,
          parent: done.parent,
          from: done.from,
          to: done.to,
          rowEstimate: done.rowEstimate,
        });
      } catch (error) {
        if (lockBusy(error)) {
          // The same read blocks the table's other months: set them all aside.
          setAside.push(p, ...todo.filter((q) => q.parent === p.parent));
          todo = todo.filter((q) => q.parent !== p.parent);
        } else {
          failed++;
          deps.log.error("could not drop a warehouse month", { partition: p.partition, error });
        }
      }
    }
  };
  for (let retry = 0, first = true; ; first = false) {
    if ((await holding(first, turn)) === null) break;
    if (todo !== null && todo.length > 0) continue;
    const wait = DROP_RETRY_MS[retry++];
    if (setAside.length === 0 || wait === undefined) break;
    deps.log.info("a read holds a warehouse table; trying its months again", {
      partitions: setAside.map((p) => p.partition),
      waitMs: wait,
    });
    await sleep(wait);
    deps.signal?.throwIfAborted();
    todo = setAside;
    setAside = [];
  }
  for (const p of [...(todo ?? []), ...setAside]) {
    failed++;
    deps.log.error("could not drop a warehouse month", {
      partition: p.partition,
      error: "a read held its table, or syncs the warehouse, on every try",
    });
  }
  if (dropped + failed > 0) deps.log.info("retention finished", { dropped, failed, ...cutoffs });
  return { dropped, failed };
}

/**
 * Registers the job and schedules it when either setting is set. When neither is, takes away a
 * schedule an earlier start left, so no job waits for a worker that won't work it.
 */
export async function startRetention(deps: RetentionDeps & { boss: PgBoss }): Promise<void> {
  if (!retentionOn(deps.settings)) {
    await deps.boss.unschedule(jobs.warehouseRetention.name);
    return;
  }
  await deps.boss.createQueue(jobs.warehouseRetention.name, {
    policy: "exclusive",
    retryLimit: 5,
    retryDelay: 30 * 60,
    expireInSeconds: RETENTION_EXPIRE_SECONDS,
  });
  await workJob(deps.boss, jobs.warehouseRetention, async (_payload, { signal }) => {
    await runRetention({ ...deps, signal });
  });
  await deps.boss.schedule(jobs.warehouseRetention.name, RETENTION_CRON);
}
