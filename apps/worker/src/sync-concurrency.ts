// How many syncs a host lets a workspace run at once (packages/plugin-api: syncConcurrency). The
// number goes with each sync job as it's queued; dispatch.ts says how the worker keeps to it.
import { workspaces, type Connection } from "@backcast/db";
import { askSyncConcurrency, type HostServices, type HostWorkspace } from "@backcast/plugin-api";
import { eq } from "drizzle-orm";

export interface ConcurrencyDeps {
  /** The host's service. Unset: every workspace gets the default. */
  syncConcurrency?: HostServices["syncConcurrency"] | undefined;
  log: { warn: (msg: string, fields?: Record<string, unknown>) => void };
}

/** The host's number for one workspace, or undefined without the service. A failure is logged. */
export function hostConcurrency(
  deps: ConcurrencyDeps,
  workspace: HostWorkspace,
): Promise<number | undefined> {
  return askSyncConcurrency(deps.syncConcurrency, workspace, (error) =>
    // The error's class only: a host's own message may name what a log shouldn't.
    deps.log.warn("the host's syncConcurrency service failed; using the default", {
      workspaceId: workspace.id,
      error: error instanceof Error ? error.name : "unknown",
    }),
  );
}

/** The same for a workspace known by its id alone, as in a running job. */
export async function concurrencyById(
  deps: ConcurrencyDeps & Pick<Connection, "tenant">,
  workspaceId: string,
): Promise<number | undefined> {
  if (!deps.syncConcurrency) return undefined;
  const [workspace] = await deps.tenant.withWorkspace(workspaceId, (tx) =>
    tx
      .select({ id: workspaces.id, slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId)),
  );
  return workspace && hostConcurrency(deps, workspace);
}
