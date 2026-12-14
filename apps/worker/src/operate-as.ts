// Sessions as a member (ADR 0030), as the worker offers them to plugins: starting and ending one
// work here as in the web app. The link's host comes from the environment alone (the install's
// address and, with workspace subdomains, its domain), the same as the web app builds it.
import { operateAsOrigin, operateAsUrl } from "@backcast/core/hosts";
import {
  checkOperateAsRequest,
  jobs,
  startOperateAs,
  workJob,
  type OperateAsRecord,
  type SystemDatabase,
  type TenantDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";
import { tellOperateAs, type HostServices, type OperateAsServices } from "@backcast/plugin-api";

export interface WorkerOperateAsDeps {
  system: Pick<SystemDatabase, "operateAs"> | undefined;
  hook: HostServices["onOperateAs"];
  log: { error: (msg: string, fields?: Record<string, unknown>) => void };
}

export interface WorkerSessionsDeps extends WorkerOperateAsDeps {
  /** The app role's pool: a session is started inside its workspace, under RLS. */
  tenant: Pick<TenantDatabase, "withWorkspace">;
  env?: Readonly<Record<string, string | undefined>>;
}

/** A started session the host refused to hear of: ended, and reported to the plugin. */
export class OperateAsHookError extends Error {
  override readonly name = "OperateAsHookError";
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

export function workerOperateAs(pluginName: string, deps: WorkerSessionsDeps): OperateAsServices {
  return {
    async operateAs(request) {
      // The same steps, in the same order, as the web app's: checked first, so a refusal records
      // nothing and calls no hook.
      const req = checkOperateAsRequest(request);
      const env = deps.env ?? process.env;
      // The slug only names the host, so any will do here.
      operateAsOrigin("check", env);
      // Ending a session whose hook failed needs the system role, so it's checked before starting.
      const system = deps.system;
      if (!system) throw new Error("starting a session needs DATABASE_SYSTEM_URL");
      const started = await deps.tenant.withWorkspace(req.workspaceId, (tx) =>
        startOperateAs(tx, pluginName, req),
      );
      if (deps.hook) {
        try {
          await tellOperateAs(deps.hook, event(started));
        } catch (error) {
          // Recorded already; ended now, so it never runs without the host having heard of it.
          // The sweep tells the host of the end: it may have taken the start after the wait.
          await system.operateAs.end(started.sessionId, "hook_failed");
          throw new OperateAsHookError(
            "The host's onOperateAs failed, so the session was ended before it started.",
            { cause: error },
          );
        }
      }
      return {
        sessionId: started.sessionId,
        url: operateAsUrl(started.workspaceSlug, started.linkToken, env),
        linkExpiresAt: started.linkExpiresAt,
        expiresAt: started.expiresAt,
      };
    },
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
