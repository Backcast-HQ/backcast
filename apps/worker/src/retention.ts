// Optional warehouse data retention (ADR 0025): a daily job drops the monthly partitions of raw,
// and of wh with agg, that are entirely past their limits. It holds the retention lock alone while
// it works, and syncs hold it shared while they write, so it never drops a month being written.
import { retentionOn, type RetentionSettings } from "@backcast/core";
import {
  jobs,
  retentionCutoffs,
  workJob,
  type AdvisoryLock,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at a quiet hour in UTC, apart from the other sweeps. */
export const RETENTION_CRON = "41 3 * * *";
/** How long the job waits for running syncs to let go of the lock before it gives up. */
export const RETENTION_LOCK_WAIT_MS = 10 * 60_000;
/** How long a sync waits for the job: longer than the job waits, plus its few seconds of work. */
export const SYNC_RETENTION_WAIT_MS = 15 * 60_000;

export interface RetentionDeps {
  settings: RetentionSettings;
  /** Runs as backcast_system: only it may run drop_expired_partition. */
  system: Pick<SystemDatabase, "expiredPartitions" | "dropExpiredPartition">;
  /** The retention lock, exclusive (RETENTION_LOCK_KEY). */
  lock: Pick<AdvisoryLock, "run">;
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
    error: (msg: string, fields?: Record<string, unknown>) => void;
  };
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Waits before each try again when a drop couldn't get its table lock within two seconds
 * (lock_not_available): a long read on the table holds it. After these, the month waits for the
 * next run.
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
 * refuses or can't lock is logged and left for the next run; the others still go.
 */
export async function runRetention(deps: RetentionDeps): Promise<RetentionOutcome> {
  if (!retentionOn(deps.settings)) return { dropped: 0, failed: 0 };
  return deps.lock.run(async () => {
    // Cutoffs are worked out under the lock, so a sync that started before can't straddle them.
    const cutoffs = retentionCutoffs(deps.settings, deps.now?.());
    const expired = await deps.system.expiredPartitions(cutoffs);
    let dropped = 0;
    let failed = 0;
    for (const p of expired) {
      try {
        const done = await dropWithRetry(deps, p.partition, p.cutoff);
        dropped++;
        deps.log.info("warehouse month dropped by retention", {
          partition: p.partition,
          parent: done.parent,
          from: done.from,
          to: done.to,
          rowEstimate: done.rowEstimate,
        });
      } catch (error) {
        failed++;
        deps.log.error("could not drop a warehouse month", { partition: p.partition, error });
      }
    }
    if (expired.length > 0) deps.log.info("retention finished", { dropped, failed, ...cutoffs });
    return { dropped, failed };
  });
}

async function dropWithRetry(deps: RetentionDeps, partition: string, cutoff: string) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await deps.system.dropExpiredPartition(partition, cutoff);
    } catch (error) {
      const wait = DROP_RETRY_MS[attempt];
      if (!lockBusy(error) || wait === undefined) throw error;
      deps.log.info("a read holds a warehouse table; trying the drop again", {
        partition,
        waitMs: wait,
      });
      await sleep(wait);
    }
  }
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
    expireInSeconds: 30 * 60,
  });
  await workJob(deps.boss, jobs.warehouseRetention, async () => {
    await runRetention(deps);
  });
  await deps.boss.schedule(jobs.warehouseRetention.name, RETENTION_CRON);
}
