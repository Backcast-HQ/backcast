// The `sessions` core service (ADR 0030) that each plugin gets in its start, and telling the
// host's onOperateAs of a session's start and end. No server-only import: instrumentation.ts
// builds the service at startup, outside any request.
import {
  checkOperateAsRequest,
  startOperateAs,
  type ActiveOperateAs,
  type OperateAsRecord,
  type SystemDatabase,
} from "@backcast/db";
import {
  tellOperateAs,
  type OperateAsLink,
  type OperateAsRequest,
  type OperateAsServices,
} from "@backcast/plugin-api";
import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getDb, getSystemDb } from "./db.ts";
import { operateAsCookieName } from "./operate-as-cookie.ts";
import { hostServices } from "./plugins.ts";
import { classifyHost, workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";

type Env = Readonly<Record<string, string | undefined>>;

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

/**
 * The session a cookie's token names, if it's open and, with workspace subdomains, the request's
 * `host` is its workspace's. The one lookup every check of a request's session makes.
 */
export async function lookupOperateAs(
  system: Pick<SystemDatabase, "operateAs">,
  token: string,
  host: string | null,
): Promise<ActiveOperateAs | null> {
  const session = await system.operateAs.active(token);
  if (!session) return null;
  const config = workspaceDomain();
  if (config) {
    const where = classifyHost(config, host);
    if (where.kind !== "workspace" || where.slug !== session.workspaceSlug) return null;
  }
  return session;
}

/** Hosts a link may be sent to over plain http: this machine only. */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/;

/**
 * The origin a workspace's links are on. Throws when there's none to build one on, or when it's
 * plain http anywhere but this machine: a session's cookie never travels unencrypted.
 */
export function operateAsOrigin(slug: string, env: Env = process.env): string {
  const config = workspaceDomain(env);
  const base = config ? workspaceOrigin(config, slug) : env.BACKCAST_BASE_URL;
  if (!base) throw new Error("BACKCAST_BASE_URL must be set to start a session as a member");
  const url = new URL(base);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.test(url.hostname))) {
    throw new Error("Sessions as a member need https (plain http works on localhost only)");
  }
  return url.origin;
}

/** The absolute URL of a link token, on the workspace's own host. */
export function operateAsUrl(slug: string, token: string, env: Env = process.env): string {
  return new URL(`/operate-as/${token}`, operateAsOrigin(slug, env)).toString();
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
      // Checked before anything is recorded or the host is told: a link that can't be built
      // never leaves a session behind. The slug only names the host, so any will do here.
      operateAsOrigin("check");
      const started = await getDb().tenant.withWorkspace(req.workspaceId, (tx) =>
        startOperateAs(tx, pluginName, req),
      );
      const hook = hostServices().onOperateAs;
      if (hook) {
        try {
          await tellOperateAs(hook, event(started));
        } catch (error) {
          // Recorded already; ended now, so it never runs without the host having heard of it.
          // The host still hears of the end, from the worker's sweep: it may have accepted the
          // start after the wait gave up.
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
