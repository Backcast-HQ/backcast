// Syncs on a schedule, fairly across workspaces (ADR 0008). Every few minutes the dispatcher asks
// backcast_system which connections are due, each workspace's most overdue first and only a few per
// workspace, and queues one job per connection. pg-boss then runs at most PER_WORKSPACE of a
// workspace's syncs at once across every worker, and never two of one connection.
import { createSyncQueue, jobs, queueSync, workJob, type SystemDatabase } from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** A connection is due when its oldest stream last synced longer ago than this. */
export const SYNC_EVERY_MINUTES = 60;
/** Syncs one workspace may run at once, across all workers. */
export const PER_WORKSPACE = 2;
/** Syncs one worker runs at once. */
export const PER_WORKER = 4;
/** Connections queued per dispatch, at most. */
export const DISPATCH_LIMIT = 200;
export const DISPATCH_CRON = "*/5 * * * *";

export interface SyncRunnerDeps {
  boss: PgBoss;
  system: Pick<SystemDatabase, "dueSyncs">;
  /** Providers this worker has a connector for. */
  providers: readonly string[];
  /** Runs one connection's sync. Throw to have the job retried. */
  sync: (req: {
    workspaceId: string;
    connectionId: string;
    /** A backfill a person asked for: these days only. */
    from?: string | undefined;
    to?: string | undefined;
    signal: AbortSignal;
  }) => Promise<void>;
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
    warn: (msg: string, fields?: Record<string, unknown>) => void;
  };
}

/** Creates the queues, starts working them, and schedules the dispatcher. */
export async function startSyncs(deps: SyncRunnerDeps): Promise<void> {
  const { boss } = deps;
  await createSyncQueue(boss);
  await boss.createQueue(jobs.syncDispatch.name, { policy: "exclusive", expireInSeconds: 5 * 60 });
  await workJob(boss, jobs.syncConnection, (payload, job) => deps.sync({ ...payload, ...job }), {
    localConcurrency: PER_WORKER,
    groupConcurrency: PER_WORKSPACE,
  });
  await workJob(boss, jobs.syncDispatch, async () => {
    await dispatch(deps);
  });
  await boss.schedule(jobs.syncDispatch.name, DISPATCH_CRON);
}

/** Queues every connection that's due. Returns how many were queued. */
export async function dispatch(
  deps: Pick<SyncRunnerDeps, "boss" | "system" | "providers" | "log">,
): Promise<number> {
  const due = await deps.system.dueSyncs({
    providers: deps.providers,
    everyMinutes: SYNC_EVERY_MINUTES,
    perWorkspace: PER_WORKSPACE,
    limit: DISPATCH_LIMIT,
  });
  let queued = 0;
  for (const next of due) {
    // One failed send mustn't cost the connections after it their turn.
    try {
      const id = await queueSync(deps.boss, next);
      if (id) queued++;
    } catch (error) {
      deps.log.warn("could not queue a sync", { ...next, error });
    }
  }
  if (due.length > 0) deps.log.info("syncs dispatched", { due: due.length, queued });
  return queued;
}
