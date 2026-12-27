// Starting a session as a member (ADR 0030), step by step, for every process that offers
// `sessions.operateAs`: the web app and the worker run this one sequence, so a check can't be
// fixed in one and missed in the other. Each process passes its own database handles and its way
// of telling the host (with the hook's timeout).
import { operateAsOrigin, operateAsUrl } from "@backcast/core/hosts";
import {
  checkOperateAsRequest,
  type startOperateAs,
  type OperateAsRecord,
  type OperateAsRequest,
} from "./operate-as.ts";
import type { AuditContext } from "./audit.ts";
import type { TenantDatabase } from "./tenant.ts";

/** A started session the host refused to hear of: ended, and reported to the plugin. */
export class OperateAsHookError extends Error {
  override readonly name = "OperateAsHookError";
}

/**
 * A session that can make changes the host's allowOperateAsWrite turned down (CR-23): ended before
 * its link was returned, and reported to the plugin.
 */
export class OperateAsWriteRefusedError extends Error {
  override readonly name = "OperateAsWriteRefusedError";
}

/** What the host's write check is asked: who would make changes where, and the session's id. */
export interface OperateAsWriteCheck {
  sessionId: string;
  workspaceId: string;
  userId: string;
  staff: OperateAsRecord["staff"];
}

/** What the host's hook is told: the record, and nothing else the start returned. */
export function operateAsEvent(record: OperateAsRecord): OperateAsRecord {
  return {
    sessionId: record.sessionId,
    workspaceId: record.workspaceId,
    userId: record.userId,
    staff: record.staff,
    reason: record.reason,
    write: record.write,
    startedAt: record.startedAt,
    expiresAt: record.expiresAt,
    endedAt: record.endedAt,
  };
}

export interface BeginOperateAsDeps {
  /** The app role's pool: the session starts inside its workspace, under RLS. */
  tenant: Pick<TenantDatabase, "withWorkspace">;
  /**
   * Records the session in its workspace: `startOperateAs`. A dependency so a test can stand in for
   * the database; every caller passes `startOperateAs` itself.
   */
  start: typeof startOperateAs;
  /** Ends a session whose hook failed, as backcast_system. */
  end: (sessionId: string) => Promise<unknown>;
  /**
   * Asks the host whether a session that can make changes may start, failing past its timeout;
   * absent with no hook. Never asked for a read-only session.
   */
  allowWrite?: (check: OperateAsWriteCheck) => Promise<boolean>;
  /**
   * What the session is logged as in the workspace's audit log (AuditGate.system): null when it
   * keeps none. Asked before the session's transaction.
   */
  audit?: (workspaceId: string) => Promise<AuditContext | null>;
  /** Tells the host of the start, failing past its timeout; absent with no hook. */
  tell?: (event: OperateAsRecord) => Promise<void>;
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Starts a session for the plugin `pluginName` and returns its one-use link: checks the request,
 * then that the link can be built and is https (plain http on localhost only), so a refusal
 * records nothing and tells no one; starts it in the workspace (a non-member is refused); for a
 * session that can make changes, asks the host's write check, and ends the session unless it says
 * yes; tells the host before the link is returned, and ends the session if that fails.
 */
export async function beginOperateAs(
  deps: BeginOperateAsDeps,
  pluginName: string,
  request: OperateAsRequest,
): Promise<{ sessionId: string; url: string; linkExpiresAt: Date; expiresAt: Date }> {
  const env = deps.env ?? process.env;
  // Checked before the workspace is touched, so a bad id is refused with a clear message.
  const req = checkOperateAsRequest(request);
  // The slug only names the host, so any will do here.
  operateAsOrigin("check", env);
  const audit = await deps.audit?.(req.workspaceId);
  const started = await deps.tenant.withWorkspace(
    req.workspaceId,
    (tx) => deps.start(tx, pluginName, req),
    { audit },
  );
  if (started.write && deps.allowWrite) {
    // Asked only once the session is recorded: if the host withdraws its permission after this
    // says yes, its own "end every session that can make changes" finds this one running.
    let allowed = false;
    let cause: unknown;
    try {
      allowed =
        (await deps.allowWrite({
          sessionId: started.sessionId,
          workspaceId: started.workspaceId,
          userId: started.userId,
          staff: { ...started.staff },
        })) === true;
    } catch (error) {
      cause = error;
    }
    if (!allowed) {
      await deps.end(started.sessionId);
      throw new OperateAsWriteRefusedError(
        cause === undefined
          ? "The host didn't allow a session that can make changes, so it was ended before it started."
          : "The host's allowOperateAsWrite failed, so the session was ended before it started.",
        ...(cause === undefined ? [] : [{ cause }]),
      );
    }
  }
  if (deps.tell) {
    try {
      await deps.tell(operateAsEvent(started));
    } catch (error) {
      // Recorded already; ended now, so it never runs without the host having heard of it. The
      // worker's sweep tells the host of the end: it may have taken the start after the wait.
      await deps.end(started.sessionId);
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
}
