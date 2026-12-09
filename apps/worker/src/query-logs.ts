// Query log rows are kept QUERY_LOG_DAYS (ADR 0004), then a daily job deletes them in every
// workspace, as backcast_system.
import { jobs, QUERY_LOG_DAYS, workJob, type SystemDatabase } from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at a quiet hour in UTC. */
export const QUERY_LOGS_SWEEP_CRON = "17 3 * * *";

export interface QueryLogSweepDeps {
  boss: PgBoss;
  system: Pick<SystemDatabase, "sweepQueryLogs">;
  log: { info: (msg: string, fields?: Record<string, unknown>) => void };
  now?: () => Date;
}

/** Deletes rows older than QUERY_LOG_DAYS. Returns how many went. */
export async function sweepQueryLogs(deps: Omit<QueryLogSweepDeps, "boss">): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const swept = await deps.system.sweepQueryLogs(new Date(now - QUERY_LOG_DAYS * 86_400_000));
  if (swept > 0) deps.log.info("query logs swept", { swept });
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
    await sweepQueryLogs(deps);
  });
  await deps.boss.schedule(jobs.queryLogsSweep.name, QUERY_LOGS_SWEEP_CRON);
}
