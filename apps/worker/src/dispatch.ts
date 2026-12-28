// Syncs on a schedule, fairly across workspaces (ADR 0008). Every few minutes the dispatcher asks
// backcast_system which connections are due, each workspace's most overdue first and only a few per
// workspace, and queues one job per connection. pg-boss then runs at most PER_WORKSPACE of a
// workspace's syncs at once across every worker, or a host's own number for it, and never two of
// one connection.
import { createSyncQueue, jobs, queueSync, workJob, type SystemDatabase } from "@backcast/db";
import {
  SYNC_CONCURRENCY_DEFAULT,
  SYNC_CONCURRENCY_MAX,
  type HostServices,
} from "@backcast/plugin-api";
import type { PgBoss } from "pg-boss";
import { hostConcurrency } from "./sync-concurrency.ts";

/** A connection is due when its oldest stream last synced longer ago than this. */
export const SYNC_EVERY_MINUTES = 60;
/** Syncs one workspace may run at once, across all workers, unless a host says otherwise. */
export const PER_WORKSPACE = SYNC_CONCURRENCY_DEFAULT;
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
  /**
   * Whether a host made the workspace read only (plugin-api: workspaceAccess): its scheduled
   * syncs aren't queued. Unset: none is. A throw counts as full access, and is logged.
   */
  readOnly?: ((workspace: { id: string; slug: string }) => Promise<boolean>) | undefined;
  /** How many syncs a host lets a workspace run at once (plugin-api). Unset: PER_WORKSPACE. */
  syncConcurrency?: HostServices["syncConcurrency"] | undefined;
  /**
   * Records each run of a sync job (sync_runs), for a host's syncJobs. A failure to record is
   * logged and never fails the sync. Unset: nothing is recorded.
   */
  runs?: SyncRunRecorder | undefined;
}

/** Where each run of a sync job is recorded: its start, then how it ended. */
export interface SyncRunRecorder {
  start: (run: { workspaceId: string; connectionId: string }) => Promise<string>;
  finish: (run: {
    workspaceId: string;
    id: string;
    state: "succeeded" | "failed";
  }) => Promise<void>;
}

/**
 * Times the dispatcher asks again for due connections after finding workspaces that are read only
 * or have a number of their own.
 */
export const READ_ONLY_ROUNDS = 5;
/** Workspaces whose syncConcurrency is asked at once, so a slow host can't outlast the dispatch. */
const ASK_AT_ONCE = 20;

/** The limit for each number a job can carry as its tier (packages/db: queueSync). */
const TIERS = Object.fromEntries(
  Array.from({ length: SYNC_CONCURRENCY_MAX }, (_, i) => [String(i + 1), i + 1]),
);

/** Creates the queues, starts working them, and schedules the dispatcher. */
export async function startSyncs(deps: SyncRunnerDeps): Promise<void> {
  const { boss } = deps;
  await createSyncQueue(boss);
  await boss.createQueue(jobs.syncDispatch.name, { policy: "exclusive", expireInSeconds: 5 * 60 });
  await workJob(boss, jobs.syncConnection, (payload, job) => recordedSync(deps, payload, job), {
    localConcurrency: PER_WORKER,
    groupConcurrency: { default: PER_WORKSPACE, tiers: TIERS },
  });
  await workJob(boss, jobs.syncDispatch, async () => {
    await dispatch(deps);
  });
  await boss.schedule(jobs.syncDispatch.name, DISPATCH_CRON);
}

/**
 * Runs one sync job, recording the run as it starts and how it ended: failed when the sync throws
 * (pg-boss then tries again, as a run of its own), succeeded otherwise.
 */
export async function recordedSync(
  deps: Pick<SyncRunnerDeps, "sync" | "runs" | "log">,
  payload: {
    workspaceId: string;
    connectionId: string;
    from?: string | undefined;
    to?: string | undefined;
  },
  job: { signal: AbortSignal },
): Promise<void> {
  const ids = { workspaceId: payload.workspaceId, connectionId: payload.connectionId };
  let runId: string | undefined;
  try {
    runId = await deps.runs?.start(ids);
  } catch (error) {
    deps.log.warn("could not record a sync run's start", { ...ids, error });
  }
  const finish = async (state: "succeeded" | "failed") => {
    if (!runId || !deps.runs) return;
    try {
      await deps.runs.finish({ workspaceId: ids.workspaceId, id: runId, state });
    } catch (error) {
      deps.log.warn("could not record a sync run's end", { ...ids, state, error });
    }
  };
  try {
    await deps.sync({ ...payload, ...job });
  } catch (error) {
    await finish("failed");
    throw error;
  }
  await finish("succeeded");
}

/** Queues every connection that's due. Returns how many were queued. */
export async function dispatch(
  deps: Pick<
    SyncRunnerDeps,
    "boss" | "system" | "providers" | "log" | "readOnly" | "syncConcurrency"
  >,
): Promise<number> {
  const ask = () =>
    deps.system.dueSyncs({
      providers: deps.providers,
      everyMinutes: SYNC_EVERY_MINUTES,
      perWorkspace: PER_WORKSPACE,
      limit: DISPATCH_LIMIT,
      ...(skip.size > 0 ? { skipWorkspaces: [...skip] } : {}),
      ...(concurrency.size > 0 ? { workspaceTurns: Object.fromEntries(concurrency) } : {}),
    });
  // Read-only workspaces are asked about once per dispatch and left out of the query, so their
  // overdue connections never take the turns of workspaces that can sync.
  const skip = new Set<string>();
  // A host's number for each workspace, asked once per dispatch too: how many turns it gets here,
  // and how many of its syncs may run at once. Turns past the default come after everyone's first.
  const concurrency = new Map<string, number>();
  const checked = new Set<string>();
  const asks = deps.readOnly !== undefined || deps.syncConcurrency !== undefined;
  let due = await ask();
  for (let round = 0; asks && round < READ_ONLY_ROUNDS; round++) {
    let found = false;
    const syncing: { id: string; slug: string }[] = [];
    for (const d of due) {
      if (checked.has(d.workspaceId)) continue;
      checked.add(d.workspaceId);
      const workspace = { id: d.workspaceId, slug: d.workspaceSlug };
      if (await isReadOnly(deps, workspace)) {
        skip.add(d.workspaceId);
        found = true;
      } else {
        syncing.push(workspace);
      }
    }
    for (let i = 0; i < syncing.length; i += ASK_AT_ONCE) {
      await Promise.all(
        syncing.slice(i, i + ASK_AT_ONCE).map(async (workspace) => {
          const n = await hostConcurrency(deps, workspace);
          if (n === undefined || n === PER_WORKSPACE) return;
          concurrency.set(workspace.id, n);
          found = true;
        }),
      );
    }
    if (!found) break;
    due = await ask();
  }
  // After the last round, workspaces the last query brought that weren't asked about wait for the
  // next dispatch: they may be read only too.
  due = due.filter((d) => !skip.has(d.workspaceId) && (!asks || checked.has(d.workspaceId)));
  if (skip.size > 0) deps.log.info("read-only workspaces skipped", { workspaces: skip.size });
  let queued = 0;
  for (const next of due) {
    // One failed send mustn't cost the connections after it their turn.
    try {
      const id = await queueSync(
        deps.boss,
        { workspaceId: next.workspaceId, connectionId: next.connectionId },
        concurrency.get(next.workspaceId),
      );
      if (id) queued++;
    } catch (error) {
      deps.log.warn("could not queue a sync", { ...next, error });
    }
  }
  if (due.length > 0) deps.log.info("syncs dispatched", { due: due.length, queued });
  return queued;
}

/** The host's answer for one workspace; a failure counts as full access, so syncs go on. */
async function isReadOnly(
  deps: Pick<SyncRunnerDeps, "log" | "readOnly">,
  workspace: { id: string; slug: string },
): Promise<boolean> {
  try {
    return (await deps.readOnly?.(workspace)) === true;
  } catch (error) {
    deps.log.warn("workspaceAccess failed; syncing as full access", {
      workspaceId: workspace.id,
      error,
    });
    return false;
  }
}
