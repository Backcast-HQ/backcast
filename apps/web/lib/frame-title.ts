// Whose name a page's title ends with: Backcast's or, for a client in a host's frame (ADR 0063),
// the frame's.
import "server-only";
import { isClient } from "./clients.ts";
import { clientFrame } from "./frame.ts";
import { hostServices } from "./plugins.ts";
import { requireWorkspace } from "./workspace.ts";

/** The frame's name for the signed-in client, or null for Backcast's own. */
export async function frameTitle(slug: string): Promise<string | null> {
  if (!hostServices().frame) return null;
  const { workspace } = await requireWorkspace(slug);
  if (!isClient(workspace.role)) return null;
  return (await clientFrame(workspace.id, workspace.slug))?.name ?? null;
}
