// What a host lets members do in a workspace (packages/plugin-api: workspaceAccess). Without the
// service, or when it fails, every workspace is full access: an outage of the host's own service
// must never lock anyone out.
import type { HostWorkspace } from "@backcast/plugin-api";
import { cache } from "react";
import { refusedInOperateAs } from "./operate-as.ts";
import { deletionLockMessage } from "./workspace-deletion.ts";

export { askWorkspaceAccess, type ReadOnly } from "./host-access.ts";
import { askWorkspaceAccess, type ReadOnly } from "./host-access.ts";

/**
 * For an API route that changes a workspace: the host's read-only answer, to refuse with, or null
 * when the route may go on. test/workspace-actions.test.ts fails if a route skips this. In an
 * operate-as session (ADR 0030) every such route is refused: none is a session's to call.
 */
export async function readOnly(
  workspace: HostWorkspace & { deleteAfter?: Date | null },
): Promise<ReadOnly | null> {
  const operating = await refusedInOperateAs();
  if (operating !== null) return { mode: "read_only", message: operating };
  // A workspace scheduled for deletion is locked (ADR 0039), whatever the host says.
  if (workspace.deleteAfter) {
    return { mode: "read_only", message: deletionLockMessage(workspace.deleteAfter) };
  }
  const access = await workspaceAccess(workspace.id, workspace.slug);
  return access.mode === "read_only" ? access : null;
}

/** The workspace's access, asked once per request (like requireWorkspace). */
export const workspaceAccess = cache(
  (id: string, slug: string): Promise<{ mode: "full" } | ReadOnly> =>
    askWorkspaceAccess({ id, slug }),
);
