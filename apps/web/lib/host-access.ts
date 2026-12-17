// The host's answer on a workspace's access (packages/plugin-api: workspaceAccess), checked. Kept
// apart from workspace-access.ts, which reads the operate-as session, so the MCP server can ask it
// too. Without the service, or when it fails, every workspace is full access: an outage of the
// host's own service must never lock anyone out.
import type { HostLink, HostWorkspace, WorkspaceAccess } from "@backcast/plugin-api";
import { safeLink } from "./host-links.ts";
import { hostServices } from "./plugins.ts";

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
