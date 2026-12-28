// The `sessions` core service (ADR 0030) that each plugin gets in its start, and telling the
// host's onOperateAs of a session's start and end. No server-only import: instrumentation.ts
// builds the service at startup, outside any request.
import {
  beginOperateAs,
  operateAsEvent,
  startOperateAs,
  type ActiveOperateAs,
  type SystemDatabase,
} from "@backcast/db";
import {
  askOperateAsWrite,
  tellOperateAs,
  type OperateAsLink,
  type OperateAsRequest,
  type OperateAsServices,
} from "@backcast/plugin-api";
import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { auditLog } from "./audit.ts";
import { getDb, getSystemDb } from "./db.ts";
import { operateAsCookieName } from "./operate-as-cookie.ts";
import { hostServices } from "./plugins.ts";
import { matchCustomHost } from "./custom-host.ts";
import { classifyHost, workspaceDomain } from "./workspace-hosts.ts";

const log = (message: string, error: unknown) => console.error(message, error);

/**
 * Tells the host a session ended, at most once (the store claims the notice first). A failure is
 * logged: the core's record is already complete.
 */
export async function announceEnd(system: SystemDatabase, sessionId: string): Promise<void> {
  const claimed = await system.operateAs.claimEndNotice(sessionId);
  const hook = hostServices().onOperateAs;
  if (!claimed || !hook) return;
  try {
    await tellOperateAs(hook, operateAsEvent(claimed));
  } catch (error) {
    log("The host's onOperateAs failed at a session's end:", error);
  }
}

/**
 * The session a cookie's token names, if it's open and, with workspace subdomains, the request's
 * `host` is its workspace's. Never on a custom domain (ADR 0063), whose DNS isn't ours. The one
 * lookup every check of a request's session makes.
 */
export async function lookupOperateAs(
  system: Pick<SystemDatabase, "operateAs">,
  token: string,
  host: string | null,
): Promise<ActiveOperateAs | null> {
  const session = await system.operateAs.active(token);
  if (!session || (await matchCustomHost(host))) return null;
  const config = workspaceDomain();
  if (config) {
    const where = classifyHost(config, host);
    if (where.kind !== "workspace" || where.slug !== session.workspaceSlug) return null;
  }
  return session;
}

/**
 * The `sessions` core service for one plugin (CoreServices.sessions): sessions it starts record
 * its name, and it can end only those.
 */
export function operateAsServices(pluginName: string): OperateAsServices {
  return {
    async operateAs(request: OperateAsRequest): Promise<OperateAsLink> {
      const { onOperateAs: hook, allowOperateAsWrite: allow } = hostServices();
      return beginOperateAs(
        {
          tenant: getDb().tenant,
          start: startOperateAs,
          audit: (workspaceId) => auditLog().system(workspaceId),
          end: (sessionId) => getSystemDb().operateAs.end(sessionId, "hook_failed"),
          ...(allow ? { allowWrite: (c) => askOperateAsWrite(allow, c) } : {}),
          ...(hook ? { tell: (e) => tellOperateAs(hook, e) } : {}),
        },
        pluginName,
        request,
      );
    },
    async endOperateAs(sessionId: string): Promise<boolean> {
      const system = getSystemDb();
      const ended = await system.operateAs.end(sessionId, "ended", pluginName);
      if (!ended) return false;
      await announceEnd(system, ended.sessionId);
      return true;
    },
    async current() {
      let token: string | undefined;
      let host: string | null;
      try {
        token = (await cookies()).get(operateAsCookieName())?.value;
        host = (await headers()).get("host");
      } catch (error) {
        // Next's own signals (a page found to be dynamic) go on; anything else is no request.
        unstable_rethrow(error);
        return null;
      }
      if (!token) return null;
      const session = await lookupOperateAs(getSystemDb(), token, host);
      if (!session) return null;
      return {
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
        userId: session.user.id,
        staff: { ...session.staff },
        write: session.write,
        expiresAt: session.expiresAt,
      };
    },
  };
}
