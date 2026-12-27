// Sessions as a member (ADR 0030), as the worker offers them to plugins: starting and ending one
// work here as in the web app, through the same beginOperateAs. The link's host comes from the
// environment alone (the install's address and, with workspace subdomains, its domain).
import {
  beginOperateAs,
  jobs,
  operateAsEvent,
  startOperateAs,
  workJob,
  type AuditGate,
  type OperateAsRecord,
  type SystemDatabase,
  type TenantDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";
import {
  askOperateAsWrite,
  tellOperateAs,
  type HostServices,
  type OperateAsServices,
} from "@backcast/plugin-api";

export interface WorkerOperateAsDeps {
  system: Pick<SystemDatabase, "operateAs"> | undefined;
  hook: HostServices["onOperateAs"];
  log: { error: (msg: string, fields?: Record<string, unknown>) => void };
}

export interface WorkerSessionsDeps extends WorkerOperateAsDeps {
  /** The app role's pool: a session is started inside its workspace, under RLS. */
  tenant: Pick<TenantDatabase, "withWorkspace">;
  /** The host's check on a session that can make changes, if it set one. */
  allowWrite?: HostServices["allowOperateAsWrite"];
  /** What a session is logged as, where a host keeps an audit log (AuditGate.system). */
  audit?: AuditGate["system"];
  env?: Readonly<Record<string, string | undefined>>;
}

/** Tells the host of a session's end, at most once. A failure is logged, not retried. */
export async function announceEnd(deps: WorkerOperateAsDeps, record: OperateAsRecord) {
  if (!deps.hook) return;
  try {
    await tellOperateAs(deps.hook, operateAsEvent(record));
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
      // Ending a session whose hook failed, or whose write the host refused, needs the system
      // role: checked first, so a worker without it records nothing.
      const system = deps.system;
      const hook = deps.hook;
      const allow = request.write ? deps.allowWrite : undefined;
      if ((hook || allow) && !system) {
        throw new Error("starting a session needs DATABASE_SYSTEM_URL");
      }
      return beginOperateAs(
        {
          tenant: deps.tenant,
          start: startOperateAs,
          ...(deps.audit ? { audit: deps.audit } : {}),
          end: (sessionId) =>
            system ? system.operateAs.end(sessionId, "hook_failed") : Promise.resolve(),
          ...(allow ? { allowWrite: (c) => askOperateAsWrite(allow, c) } : {}),
          ...(hook ? { tell: (e) => tellOperateAs(hook, e) } : {}),
          ...(deps.env ? { env: deps.env } : {}),
        },
        pluginName,
        request,
      );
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
