// The `sessions` core service (ADR 0030) that each plugin gets in its start, and telling the
// host's onOperateAs of a session's start and end. No server-only import: instrumentation.ts
// builds the service at startup, outside any request.
import {
  checkOperateAsRequest,
  startOperateAs,
  type OperateAsRecord,
  type SystemDatabase,
} from "@backcast/db";
import {
  tellOperateAs,
  type OperateAsLink,
  type OperateAsRequest,
  type OperateAsServices,
} from "@backcast/plugin-api";
import { getDb, getSystemDb } from "./db.ts";
import { hostServices } from "./plugins.ts";
import { workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";

const log = (message: string, error: unknown) => console.error(message, error);

const event = (record: OperateAsRecord) => ({
  sessionId: record.sessionId,
  workspaceId: record.workspaceId,
  userId: record.userId,
  staff: record.staff,
  reason: record.reason,
  write: record.write,
  startedAt: record.startedAt,
  expiresAt: record.expiresAt,
  endedAt: record.endedAt,
});

/**
 * Tells the host a session ended, at most once (the store claims the notice first). A failure is
 * logged: the core's record is already complete.
 */
export async function announceEnd(system: SystemDatabase, sessionId: string): Promise<void> {
  const claimed = await system.operateAs.claimEndNotice(sessionId);
  const hook = hostServices().onOperateAs;
  if (!claimed || !hook) return;
  try {
    await tellOperateAs(hook, event(claimed));
  } catch (error) {
    log("The host's onOperateAs failed at a session's end:", error);
  }
}

/** The absolute URL of a link token, on the workspace's own host. */
export function operateAsUrl(slug: string, token: string): string {
  const config = workspaceDomain();
  const base = config ? workspaceOrigin(config, slug) : process.env.BACKCAST_BASE_URL;
  if (!base) throw new Error("BACKCAST_BASE_URL must be set to start a session as a member");
  return new URL(`/operate-as/${token}`, base).toString();
}

/** A started session the host refused to hear of: ended, and reported to the plugin. */
export class OperateAsHookError extends Error {
  override readonly name = "OperateAsHookError";
}

/**
 * The `sessions` core service for one plugin (CoreServices.sessions): sessions it starts record
 * its name, and it can end only those.
 */
export function operateAsServices(pluginName: string): OperateAsServices {
  return {
    async operateAs(request: OperateAsRequest): Promise<OperateAsLink> {
      // Checked before the workspace is touched, so a bad id is refused with a clear message.
      const req = checkOperateAsRequest(request);
      const started = await getDb().tenant.withWorkspace(req.workspaceId, (tx) =>
        startOperateAs(tx, pluginName, req),
      );
      const hook = hostServices().onOperateAs;
      if (hook) {
        try {
          await tellOperateAs(hook, event(started));
        } catch (error) {
          // Recorded already; ended now, so it never runs without the host having heard of it.
          await getSystemDb().operateAs.end(started.sessionId, "hook_failed");
          throw new OperateAsHookError(
            "The host's onOperateAs failed, so the session was ended before it started.",
            { cause: error },
          );
        }
      }
      return {
        sessionId: started.sessionId,
        url: operateAsUrl(started.workspaceSlug, started.linkToken),
        linkExpiresAt: started.linkExpiresAt,
        expiresAt: started.expiresAt,
      };
    },
    async endOperateAs(sessionId: string): Promise<boolean> {
      const system = getSystemDb();
      const ended = await system.operateAs.end(sessionId, "ended", pluginName);
      if (!ended) return false;
      await announceEnd(system, ended.sessionId);
      return true;
    },
  };
}
