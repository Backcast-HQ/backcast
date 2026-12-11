// Sessions as a member (ADR 0030), as the worker offers them to plugins. Starting one needs the
// workspace's host, which only the web app knows, so operateAs is the web app's; ending one works
// here too.
import { jobs, workJob, type OperateAsRecord, type SystemDatabase } from "@backcast/db";
import type { PgBoss } from "pg-boss";
import { tellOperateAs, type HostServices, type OperateAsServices } from "@backcast/plugin-api";

export interface WorkerOperateAsDeps {
  system: Pick<SystemDatabase, "operateAs"> | undefined;
  hook: HostServices["onOperateAs"];
  log: { error: (msg: string, fields?: Record<string, unknown>) => void };
}

const event = (r: OperateAsRecord) => ({
  sessionId: r.sessionId,
  workspaceId: r.workspaceId,
  userId: r.userId,
  staff: r.staff,
  reason: r.reason,
  write: r.write,
  startedAt: r.startedAt,
  expiresAt: r.expiresAt,
  endedAt: r.endedAt,
});

/** Tells the host of a session's end, at most once. A failure is logged, not retried. */
export async function announceEnd(deps: WorkerOperateAsDeps, record: OperateAsRecord) {
  if (!deps.hook) return;
  try {
    await tellOperateAs(deps.hook, event(record));
  } catch (error) {
    deps.log.error("the host's onOperateAs failed at a session's end", {
      sessionId: record.sessionId,
      error,
    });
  }
}

export function workerOperateAs(pluginName: string, deps: WorkerOperateAsDeps): OperateAsServices {
  return {
    operateAs: () =>
      Promise.reject(
        new Error("sessions.operateAs is offered in the web app's process only, not the worker's"),
      ),
    async endOperateAs(sessionId) {
      if (!deps.system) throw new Error("ending a session needs DATABASE_SYSTEM_URL");
      const ended = await deps.system.operateAs.end(sessionId, "ended", pluginName);
      if (!ended) return false;
      const claimed = await deps.system.operateAs.claimEndNotice(ended.sessionId);
      if (claimed) await announceEnd(deps, claimed);
      return true;
    },
    // The worker serves no web requests, so nothing it runs is in a session.
    current: () => Promise.resolve(null),
  };
}

/** Every minute: a session's end reaches the host within about a minute of its expiry. */
export const OPERATE_AS_SWEEP_CRON = "* * * * *";
/** Sessions told per batch. */
const SWEEP_BATCH = 100;

/**
 * Ends sessions whose link went unused or whose time ran out, so the record says when and why, and
 * tells the host of each end the core hasn't yet. Returns how many it told.
 */
export async function sweepOperateAs(
  deps: WorkerOperateAsDeps & { system: Pick<SystemDatabase, "operateAs"> },
): Promise<number> {
  let told = 0;
  for (;;) {
    const ended = await deps.system.operateAs.sweep(SWEEP_BATCH);
    for (const record of ended) await announceEnd(deps, record);
    told += ended.length;
    if (ended.length < SWEEP_BATCH) return told;
  }
}

/** Registers the sweep and schedules it. */
export async function startOperateAsSweep(
  deps: WorkerOperateAsDeps & { boss: PgBoss; system: Pick<SystemDatabase, "operateAs"> },
): Promise<void> {
  await deps.boss.createQueue(jobs.operateAsSweep.name, {
    policy: "exclusive",
    retryLimit: 0,
    expireInSeconds: 5 * 60,
  });
  await workJob(deps.boss, jobs.operateAsSweep, async () => {
    await sweepOperateAs(deps);
  });
  await deps.boss.schedule(jobs.operateAsSweep.name, OPERATE_AS_SWEEP_CRON);
}
