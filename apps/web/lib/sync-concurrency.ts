// How many syncs a host lets a workspace run at once (packages/plugin-api: syncConcurrency), asked
// when someone starts a sync or a backfill. The number goes with the job; the worker keeps to it.
import { askSyncConcurrency, type HostWorkspace } from "@backcast/plugin-api";
import { hostServices } from "./plugins.ts";

/** The host's number, the default if the service fails, or undefined without the service. */
export function syncConcurrency(workspace: HostWorkspace): Promise<number | undefined> {
  return askSyncConcurrency(hostServices().syncConcurrency, workspace, (error) =>
    // The error's class only: a host's own message may name what a log shouldn't.
    console.error(
      `The host's syncConcurrency service failed for ${workspace.slug}; using the default:`,
      error instanceof Error ? error.name : "unknown",
    ),
  );
}
