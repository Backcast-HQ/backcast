// What a host lets members do in a workspace (packages/plugin-api: workspaceAccess). Without the
// service, or when it fails, every workspace is full access: an outage of the host's own service
// must never lock anyone out.
import type { HostLink, HostWorkspace, WorkspaceAccess } from "@backcast/plugin-api";
import { cache } from "react";
import { safeLink } from "./host-links.ts";
import { refusedInOperateAs } from "./operate-as.ts";
import { hostServices } from "./plugins.ts";
import { deletionLockMessage } from "./workspace-deletion.ts";

const FULL: WorkspaceAccess = { mode: "full" };
const DEFAULT_MESSAGE = "This workspace is read only.";

/** A read-only answer, cleaned up: a message to show, and its action only if it's safe. */
export type ReadOnly = { mode: "read_only"; message: string; action?: HostLink };

/** The host's answer, checked: anything but a read-only answer counts as full access. */
export async function askWorkspaceAccess(
  workspace: HostWorkspace,
  log: (message: string, error: unknown) => void = (m, e) => console.error(m, e),
): Promise<{ mode: "full" } | ReadOnly> {
  const ask = hostServices().workspaceAccess;
  if (!ask) return FULL as { mode: "full" };
  let answer: WorkspaceAccess;
  try {
    answer = await ask({ id: workspace.id, slug: workspace.slug });
  } catch (error) {
    log(
      `The host's workspaceAccess service failed for ${workspace.slug}; allowing full access:`,
      error,
    );
    return FULL as { mode: "full" };
  }
  if (answer?.mode !== "read_only") return FULL as { mode: "full" };
  const message =
    typeof answer.message === "string" && answer.message.trim()
      ? answer.message.trim()
      : DEFAULT_MESSAGE;
  const action = safeLink(answer.action);
  return action ? { mode: "read_only", message, action } : { mode: "read_only", message };
}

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
