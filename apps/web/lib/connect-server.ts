import "server-only";
import { createLogger } from "@backcast/core";
import { ConnectError, type ConnectDeps } from "./connect.ts";
import { canManageConnections } from "./connections.ts";
import { getDb, getVault } from "./db.ts";
import { connectHttp, e2eDemoLogin } from "./e2e-google.ts";
import { inWorkspace, type WorkspaceContext } from "./workspace.ts";

const log = createLogger({ fields: { service: "web", task: "connect" } });

/** Only owners and admins may add logins and connections. */
export class ForbiddenError extends Error {
  override readonly name = "ForbiddenError";
  constructor() {
    super("Only owners and admins can add connections");
  }
}

/** The connect flow's dependencies for the signed-in person in this workspace. */
export function connectDeps(ctx: WorkspaceContext): ConnectDeps {
  return {
    db: getDb(),
    // Read when first needed, so a form error shows before a missing master key would.
    get vault() {
      return getVault();
    },
    workspaceId: ctx.workspace.id,
    // Every write checks the role again, in its own transaction, before it touches anything.
    write: (fn) =>
      inWorkspace(ctx, (tx, role) => {
        if (!canManageConnections(role)) throw new ForbiddenError();
        return fn(tx);
      }),
    http: connectHttp(),
    log: (message, fields) => log.info(message, fields),
    now: () => new Date(),
    // Null outside e2e runs, as the stand-in `http` above is the network.
    standInLogin: (provider, account) => e2eDemoLogin(provider, account),
  };
}

/** Logs a failed step without its message's details reaching the page. */
export function logFailure(step: string, provider: string, error: unknown): void {
  // A form mistake (a missing field, a malformed key) is the person's to fix, not an incident.
  if (error instanceof ConnectError) return;
  log.warn(`connect: ${step} failed`, { provider, error });
}
