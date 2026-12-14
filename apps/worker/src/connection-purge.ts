// Deletes a removed connection's data (issue #25). Removing a connection in the app marks it
// removed, settles its efforts and queues this job; the job deletes its raw and wh rows a table and
// a month at a time, each in its own short transaction, then the connection itself. A sweep sends
// the job again for any removed connection still there, so a crash, a lost send or spent retries
// only delay it. Running it again is safe: each step deletes only what's still there.
import {
  createConnectionPurgeQueue,
  finishConnectionPurge,
  jobs,
  purgeStep,
  purgeSteps,
  removedConnection,
  sendConnectionPurge,
  workJob,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { settleRemovedEfforts } from "@backcast/goals";
import type { PgBoss } from "pg-boss";

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
};

export interface ConnectionPurgeDeps {
  db: Connection;
  /** Only the sweep needs it; without it, purges still run when the web app queues them. */
  system?: Pick<SystemDatabase, "pendingConnectionPurges"> | undefined;
  log: Log;
  now?: () => Date;
}

export type PurgeResult =
  { outcome: "purged"; rows: number; efforts: number } | { outcome: "missing" };

/** Postgres's error code, on the error or the driver error it wraps. */
function pgCode(error: unknown): string | undefined {
  for (let e = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

/**
 * Purges one removed connection in its workspace. Does nothing to a connection that isn't removed,
 * or isn't in that workspace. Throws on a failure, and stops between batches once `signal` aborts,
 * so the job retries from where it got to.
 */
export async function purgeConnection(
  deps: Pick<ConnectionPurgeDeps, "db" | "log">,
  ids: { workspaceId: string; connectionId: string },
  signal?: AbortSignal,
): Promise<PurgeResult> {
  const { db, log } = deps;
  const inWorkspace = <T>(fn: Parameters<typeof db.tenant.withWorkspace<T>>[1]) =>
    db.tenant.withWorkspace(ids.workspaceId, fn);
  // Only a connection a person removed: never one in use, whatever the payload says.
  if (!(await inWorkspace((tx) => removedConnection(tx, ids.connectionId)))) {
    return { outcome: "missing" };
  }
  const steps = await inWorkspace((tx) => purgeSteps(tx, ids.connectionId));
  let rows = 0;
  for (const step of steps) {
    signal?.throwIfAborted();
    rows += await inWorkspace((tx) => purgeStep(tx, ids.connectionId, step));
  }
  signal?.throwIfAborted();
  // The connection last, with its efforts settled as the removal settled the rest. A sync or
  // discovery still running on it can deadlock with this; Postgres aborts one, and this tries again.
  let finished: { efforts: number } | null;
  for (let tries = 1; ; tries += 1) {
    try {
      finished = await inWorkspace(async (tx) => {
        const done = await finishConnectionPurge(tx, ids.connectionId);
        if (!done) return null;
        return { efforts: await settleRemovedEfforts(tx, done.brandId, done.efforts) };
      });
      break;
    } catch (error) {
      if (pgCode(error) === "40P01" && tries < 3) continue;
      throw error;
    }
  }
  if (!finished) return { outcome: "missing" };
  log.info("removed connection purged", { ...ids, rows, efforts: finished.efforts });
  return { outcome: "purged", rows, efforts: finished.efforts };
}

/** Every fifteen minutes. */
export const CONNECTION_PURGE_SWEEP_CRON = "*/15 * * * *";
/** A removal this recent may still have its first job queued or running. */
const SWEEP_AFTER_MS = 10 * 60_000;
/** Past this, a purge still not done is logged at error level on every sweep. */
const OVERDUE_MS = 86_400_000;

/** Sends the purge again for each removed connection still there. Returns how many were sent. */
export async function sweepConnectionPurges(
  deps: Pick<ConnectionPurgeDeps, "log"> & {
    system: Pick<SystemDatabase, "pendingConnectionPurges">;
    send: (ids: { workspaceId: string; connectionId: string }) => Promise<unknown>;
    now?: () => Date;
  },
): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const pending = await deps.system.pendingConnectionPurges(new Date(now - SWEEP_AFTER_MS));
  for (const p of pending) {
    await deps.send({ workspaceId: p.workspaceId, connectionId: p.connectionId });
  }
  const overdue = pending.filter((p) => p.removedAt.getTime() < now - OVERDUE_MS);
  if (overdue.length > 0) {
    deps.log.error("removed connections over a day old are still not purged", {
      connections: overdue.map((p) => p.connectionId),
    });
  }
  return pending.length;
}

/** Registers the job and its sweep. */
export async function startConnectionPurges(
  deps: ConnectionPurgeDeps & { boss: PgBoss },
): Promise<void> {
  const { boss, system } = deps;
  await createConnectionPurgeQueue(boss);
  await workJob(boss, jobs.connectionPurge, async (ids, job) => {
    await purgeConnection(deps, ids, job.signal);
  });
  if (!system) {
    deps.log.warn("removed connections aren't swept: DATABASE_SYSTEM_URL is not set");
    return;
  }
  await boss.createQueue(jobs.connectionPurgeSweep.name, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
  });
  await workJob(boss, jobs.connectionPurgeSweep, async () => {
    await sweepConnectionPurges({
      ...deps,
      system,
      send: (ids) => sendConnectionPurge(boss, ids),
    });
  });
  await boss.schedule(jobs.connectionPurgeSweep.name, CONNECTION_PURGE_SWEEP_CRON);
}
