// The address a workspace's links go on when they leave the app: its custom domain (ADR 0063) while
// the request is on it, or when a host's plugin names one, and otherwise today's.
import "server-only";
import { customHosts } from "./custom-host.ts";
import { sharedUrl, workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";
import { currentCustomHost } from "./workspace-session.ts";

type Workspace = { id: string; slug: string };

/** The workspace's custom origin, or null. */
async function customOrigin(workspace: Workspace): Promise<string | null> {
  const at = await currentCustomHost();
  if (at?.workspaceId === workspace.id) return at.origin;
  return (await customHosts()?.originFor(workspace.id)) ?? null;
}

/** A share link's address. The shared host serves every link; a custom domain, its workspace's. */
export async function shareLinkUrl(workspace: Workspace, token: string): Promise<string> {
  const origin = await customOrigin(workspace);
  return origin ? `${origin}/r/${token}` : sharedUrl(`/r/${token}`);
}

/**
 * What an invitation's link starts with. With workspace subdomains it's the workspace's own host;
 * there and on a custom domain, /invite is handed to the shared host, where it's accepted.
 */
export async function invitationBase(workspace: Workspace): Promise<string> {
  const origin = await customOrigin(workspace);
  if (origin) return origin;
  const config = workspaceDomain();
  return config ? workspaceOrigin(config, workspace.slug) : (process.env.BACKCAST_BASE_URL ?? "");
}
