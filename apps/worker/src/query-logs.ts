// Query log rows are kept QUERY_LOG_DAYS (ADR 0004), and sync runs SYNC_RUN_KEEP_DAYS after they
// end; then a daily job deletes them in every workspace, as backcast_system. The same job expires
// open AI drafts past their time and deletes expired and discarded ones (ADR 0037).
import {
  jobs,
  QUERY_LOG_DAYS,
  SYNC_RUN_KEEP_DAYS,
  workJob,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at a quiet hour in UTC. */
export const QUERY_LOGS_SWEEP_CRON = "17 3 * * *";

export interface QueryLogSweepDeps {
  boss: PgBoss;
  system: Pick<SystemDatabase, "sweepQueryLogs" | "sweepSyncRuns" | "sweepAiDrafts">;
  log: { info: (msg: string, fields?: Record<string, unknown>) => void };
  now?: () => Date;
}

/** Deletes rows older than QUERY_LOG_DAYS. Returns how many went. */
export async function sweepQueryLogs(
  deps: Omit<QueryLogSweepDeps, "boss" | "system"> & {
    system: Pick<SystemDatabase, "sweepQueryLogs">;
  },
): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const swept = await deps.system.sweepQueryLogs(new Date(now - QUERY_LOG_DAYS * 86_400_000));
  if (swept > 0) deps.log.info("query logs swept", { swept });
  return swept;
}

/** Deletes sync runs that ended over SYNC_RUN_KEEP_DAYS ago. Returns how many went. */
export async function sweepSyncRuns(
  deps: Omit<QueryLogSweepDeps, "boss" | "system"> & {
    system: Pick<SystemDatabase, "sweepSyncRuns">;
  },
): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const swept = await deps.system.sweepSyncRuns(new Date(now - SYNC_RUN_KEEP_DAYS * 86_400_000));
  if (swept > 0) deps.log.info("sync runs swept", { swept });
  return swept;
}

/** Expires open AI drafts past their time and deletes old resolved ones. Returns the counts. */
export async function sweepAiDrafts(
  deps: Omit<QueryLogSweepDeps, "boss" | "system"> & {
    system: Pick<SystemDatabase, "sweepAiDrafts">;
  },
): Promise<{ expired: number; deleted: number }> {
  const swept = await deps.system.sweepAiDrafts(deps.now?.() ?? new Date());
  if (swept.expired > 0 || swept.deleted > 0) deps.log.info("ai drafts swept", swept);
  return swept;
}

/** Registers the job and schedules it. */
export async function startQueryLogSweep(deps: QueryLogSweepDeps): Promise<void> {
  await deps.boss.createQueue(jobs.queryLogsSweep.name, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 600,
    expireInSeconds: 15 * 60,
  });
  await workJob(deps.boss, jobs.queryLogsSweep, async () => {
    // Each runs each day; one failing doesn't keep the others from their turn.
    const results = await Promise.allSettled([
      sweepQueryLogs(deps),
      sweepSyncRuns(deps),
      sweepAiDrafts(deps),
    ]);
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
  });
  await deps.boss.schedule(jobs.queryLogsSweep.name, QUERY_LOGS_SWEEP_CRON);
}
