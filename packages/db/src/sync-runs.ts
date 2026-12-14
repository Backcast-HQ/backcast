// Each run of a connection's sync job (migration 0074), so a host can read a workspace's sync
// backlog and sync minutes without reading pg-boss's tables. The worker records a run as it starts
// and finishes it as it ends; the daily sweep deletes runs SYNC_RUN_KEEP_DAYS after they end.
import { and, asc, eq, gte, isNull, not, or, sql } from "drizzle-orm";
import { queuedSyncJobs, SYNC_JOB_EXPIRE_SECONDS } from "./jobs.ts";
import { syncRuns } from "./schema/sync-runs.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

/** Runs are kept at least this many days after they end. */
export const SYNC_RUN_KEEP_DAYS = 35;

/** Records that a run of a connection's sync job has started. Returns its id. */
export async function startSyncRun(
  tenant: TenantDatabase,
  run: { workspaceId: string; connectionId: string },
): Promise<string> {
  const [row] = await tenant.withWorkspace(run.workspaceId, (tx) =>
    tx
      .insert(syncRuns)
      .values({ workspaceId: run.workspaceId, connectionId: run.connectionId })
      .returning({ id: syncRuns.id }),
  );
  if (!row) throw new Error("sync run not recorded");
  return row.id;
}

/** Records how a run ended, once: a run already finished is left as it is. */
export async function finishSyncRun(
  tenant: TenantDatabase,
  run: { workspaceId: string; id: string; state: "succeeded" | "failed" },
): Promise<void> {
  await tenant.withWorkspace(run.workspaceId, (tx) =>
    tx
      .update(syncRuns)
      .set({ state: run.state, finishedAt: sql`greatest(now(), ${syncRuns.startedAt})` })
      .where(and(eq(syncRuns.id, run.id), eq(syncRuns.state, "running"))),
  );
}

/** Where a sync job stands. */
export type SyncJobState = "queued" | "running" | "succeeded" | "failed";

/** One sync job: waiting in the queue, or a run of it. */
export interface SyncJob {
  workspaceId: string;
  connectionId: string;
  state: SyncJobState;
  /** When the run started; null while queued. */
  startedAt: Date | null;
  /** When the run ended; null while queued or running, and for a run whose worker stopped. */
  finishedAt: Date | null;
}

/**
 * A workspace's sync jobs, or every workspace's: each one queued now, and each run that ended at
 * or after `since` or is still running. Runs come oldest first, then the queued jobs, oldest first.
 *
 * A run succeeded when its job ran to the end, even if some of its streams failed: those failures
 * are the connection's health, not the job's. A run failed when its job threw (pg-boss then tries
 * again, as a run of its own). A run whose worker stopped before it ended (a crash, a lost
 * machine) is reported as failed, with no finish time, once its job's expiry has passed; it's left
 * out when it started before `since`. Runs are kept at least SYNC_RUN_KEEP_DAYS after they end.
 *
 * Runs and queued jobs are read one after the other, so a job that starts between the two reads
 * may be missed by both, or counted in both, for that moment.
 *
 * A stable contract: a host calls it as backcast_system, which sees every workspace; inside a
 * workspace as backcast_app it sees only that workspace's. `tx` is anything that can select: a
 * transaction or a database. Keep its name, arguments and result as they are; add to the result
 * only in ways that don't break a caller.
 */
export async function syncJobs(
  tx: Pick<ScopedTx, "select" | "execute">,
  opts: { workspaceId?: string | undefined; since: Date },
): Promise<SyncJob[]> {
  const expiry = sql`make_interval(secs => ${SYNC_JOB_EXPIRE_SECONDS})`;
  const abandoned = sql`(${syncRuns.state} = 'running' and ${syncRuns.startedAt} < now() - ${expiry})`;
  const runs = await tx
    .select({
      workspaceId: syncRuns.workspaceId,
      connectionId: syncRuns.connectionId,
      state: sql<SyncJobState>`case when ${abandoned} then 'failed' else ${syncRuns.state} end`,
      startedAt: syncRuns.startedAt,
      finishedAt: syncRuns.finishedAt,
    })
    .from(syncRuns)
    .where(
      and(
        opts.workspaceId === undefined ? undefined : eq(syncRuns.workspaceId, opts.workspaceId),
        or(
          gte(syncRuns.finishedAt, opts.since),
          // Running now; or stopped without finishing, by when it started.
          and(isNull(syncRuns.finishedAt), or(not(abandoned), gte(syncRuns.startedAt, opts.since))),
        ),
      ),
    )
    .orderBy(asc(syncRuns.startedAt), asc(syncRuns.id));
  const queued = await queuedSyncJobs(tx, { workspaceId: opts.workspaceId });
  return [
    ...runs,
    ...queued.map((q) => ({ ...q, state: "queued" as const, startedAt: null, finishedAt: null })),
  ];
}
