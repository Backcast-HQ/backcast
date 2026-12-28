// Where someone whose sign-in opens one workspace goes from the shared host (ADR 0064): with
// workspace subdomains the workspace is on another host, which needs a session of its own first.
import "server-only";
import { myWorkspaces } from "./workspace.ts";
import { enterAt } from "./handoff.ts";
import { returnPath } from "./handoff-paths.ts";
import { ownPlace } from "./places.ts";
import type { SignedInUser } from "./session.ts";
import { workspacePath } from "./workspace-hosts.ts";
import { currentPlace } from "./workspace-session.ts";

/** Their workspace's address from here: this host's own when it serves it, or by way of the handoff. */
export async function onlyWorkspaceUrl(
  workspace: { id: string; slug: string },
  next = "/",
): Promise<string> {
  const here = await currentPlace();
  const own = ownPlace(workspace);
  if (here?.workspaceId === workspace.id || !own) return workspacePath(workspace.slug);
  return enterAt(own, returnPath(next));
}

/**
 * Where to go instead of a sign-in form, already signed in to one workspace: the page in it that was
 * asked for (`next`, safe already), or null when that's somewhere else, which needs another sign-in.
 */
export async function heldNext(user: SignedInUser, next: string): Promise<string | null> {
  const [only] = await myWorkspaces(user.id);
  if (!only) return null;
  if (next === "/") return onlyWorkspaceUrl(only);
  const own = ownPlace(only);
  if (own) {
    const url = URL.parse(next);
    return url?.origin === own.origin
      ? enterAt(own, returnPath(`${url.pathname}${url.search}`))
      : null;
  }
  return next === `/w/${only.slug}` || next.startsWith(`/w/${only.slug}/`) ? next : null;
}
