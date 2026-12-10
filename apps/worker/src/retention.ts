// Optional warehouse data retention (ADR 0025): a daily job drops the monthly partitions of raw,
// and of wh with agg, that are entirely past their limits. It holds the retention lock alone while
// it drops, and syncs hold it shared while they write, so it never drops a month being written.
import { retentionOn, type RetentionSettings } from "@backcast/core";
import {
  jobs,
  retentionCutoffs,
  workJob,
  type AdvisoryLock,
  type ExpiredPartition,
  type RetentionCutoffs,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at a quiet hour in UTC, apart from the other sweeps. */
export const RETENTION_CRON = "41 3 * * *";
/**
 * How long, in all, the job tries for the lock while syncs hold it, before it gives up for now.
 * It never waits in line for it: it tries, and if a sync holds it, sleeps and tries again, so no
 * sync ever queues behind a job that is waiting.
 */
export const RETENTION_LOCK_WAIT_MS = 25 * 60_000;
/** How often the job tries for the lock while syncs hold it. */
export const RETENTION_POLL_MS = 15_000;
/**
 * How long a sync waits for the job: only while the job drops a round of months, seconds plus two
 * for each table a long read blocks. It counts inside the sync's own deadline.
 */
export const SYNC_RETENTION_WAIT_MS = 2 * 60_000;
/** The job's pg-boss expiry: its tries for the lock, its waits between rounds and the rounds. */
export const RETENTION_EXPIRE_SECONDS = 45 * 60;

export interface RetentionDeps {
  settings: RetentionSettings;
  /** Runs as backcast_system: only it may run drop_expired_partition. */
  system: Pick<SystemDatabase, "expiredPartitions" | "dropExpiredPartition">;
  /** The retention lock, exclusive (RETENTION_LOCK_KEY), taken only when free. */
  lock: Pick<AdvisoryLock, "tryRun">;
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
    error: (msg: string, fields?: Record<string, unknown>) => void;
  };
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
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
 * Drops every partition past its limit, one at a time, logging each. A partition the function
 * refuses is logged and left for the next run; the others still go. A table a read holds is set
 * aside with all its months, and tried again in later rounds, each under the lock taken afresh.
 */
export async function runRetention(deps: RetentionDeps): Promise<RetentionOutcome> {
  if (!retentionOn(deps.settings)) return { dropped: 0, failed: 0 };
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let dropped = 0;
  let failed = 0;
  const run: { cutoffs?: RetentionCutoffs } = {};
  let pending: ExpiredPartition[] | null = null;
  let polled = 0;
  // Each round takes the lock only when no sync holds it, trying every RETENTION_POLL_MS, for
  // RETENTION_LOCK_WAIT_MS in all across the run.
  const holding = async <T>(fn: () => Promise<T>): Promise<T | null> => {
    for (;;) {
      const got = await deps.lock.tryRun(fn);
      if (got.ran) return got.value;
      if (polled >= RETENTION_LOCK_WAIT_MS) return null;
      polled += RETENTION_POLL_MS;
      await sleep(RETENTION_POLL_MS);
    }
  };
  for (let round = 0; ; round += 1) {
    const left = await holding(async () => {
      // Cutoffs are worked out under the lock, so a sync that started before can't straddle them.
      // Later rounds keep them: a month expired then is still expired.
      run.cutoffs ??= retentionCutoffs(deps.settings, deps.now?.());
      const todo = pending ?? (await deps.system.expiredPartitions(run.cutoffs));
      const blocked = new Set<string>();
      const later: ExpiredPartition[] = [];
      for (const p of todo) {
        if (blocked.has(p.parent)) {
          later.push(p);
          continue;
        }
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
            blocked.add(p.parent);
            later.push(p);
          } else {
            failed++;
            deps.log.error("could not drop a warehouse month", { partition: p.partition, error });
          }
        }
      }
      return later;
    });
    if (left === null) {
      // Syncs held the warehouse throughout. With nothing done yet, fail so pg-boss tries the job
      // again later; otherwise what's left waits for the next run.
      if (pending === null) {
        throw new Error("syncs held the warehouse throughout; data retention will try again");
      }
      break;
    }
    pending = left;
    const wait = DROP_RETRY_MS[round];
    if (pending.length === 0 || wait === undefined) break;
    deps.log.info("a read holds a warehouse table; trying its months again", {
      partitions: pending.map((p) => p.partition),
      waitMs: wait,
    });
    await sleep(wait);
  }
  for (const p of pending ?? []) {
    failed++;
    deps.log.error("could not drop a warehouse month", {
      partition: p.partition,
      error: "a read held its table, or syncs the warehouse, on every try",
    });
  }
  if (dropped + failed > 0)
    deps.log.info("retention finished", { dropped, failed, ...run.cutoffs });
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
  await workJob(deps.boss, jobs.warehouseRetention, async () => {
    await runRetention(deps);
  });
  await deps.boss.schedule(jobs.warehouseRetention.name, RETENTION_CRON);
}
