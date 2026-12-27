// When a plugin's change is refused, whichever core service it asks through (ADR 0059): inside an
// operate-as session (ADR 0030), in a workspace the host made read only (ADR 0017), and in one
// scheduled for deletion (ADR 0039). The web app and the worker say how the first two are known.
import { eq } from "drizzle-orm";
import { workspaces } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

/** A change a plugin asked for that the core won't make now. Its message is for the plugin's log. */
export class PluginRefusedError extends Error {
  override readonly name = "PluginRefusedError";
}

export interface PluginChangeDeps {
  /** Whether the request being handled runs in an operate-as session. The worker has none. */
  operating?: () => Promise<boolean>;
  /** Whether the host made the workspace read only. A host that fails counts as full access. */
  readOnly?: (workspace: { id: string; slug: string }) => Promise<boolean>;
}

/** Refuses anything asked for from inside an operate-as session. */
export async function refuseInSession(deps: PluginChangeDeps): Promise<void> {
  if (await deps.operating?.()) {
    throw new PluginRefusedError("this can't be done in a session as a member");
  }
}

/** Refuses a change in a workspace its host made read only. Asked outside any transaction. */
export async function refuseReadOnly(
  deps: PluginChangeDeps,
  workspace: { id: string; slug: string },
): Promise<void> {
  if (await deps.readOnly?.(workspace)) {
    throw new PluginRefusedError("this workspace is read only");
  }
}

/**
 * The workspace as this transaction sees it. Throws when there's none by that id, or it's
 * scheduled for deletion.
 */
export async function openWorkspace(
  tx: Pick<ScopedTx, "select">,
  workspaceId: string,
): Promise<{ id: string; name: string; slug: string }> {
  const [row] = await tx
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      deleteAfter: workspaces.deleteAfter,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!row) throw new PluginRefusedError("no workspace has that id");
  if (row.deleteAfter) throw new PluginRefusedError("this workspace is scheduled for deletion");
  return { id: row.id, name: row.name, slug: row.slug };
}
