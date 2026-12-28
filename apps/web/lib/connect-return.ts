// Where someone goes back to after signing in with a platform. That always happens on the shared
// host; someone who started on their workspace's custom domain (ADR 0063) goes back there.
import { matchCustomHost } from "./custom-host.ts";
import { publicUrl, workspacePath, workspaceUrl } from "./workspace-hosts.ts";

/**
 * Builds the workspace's addresses: on `from`, when that's the workspace's custom domain now, and
 * otherwise on its usual host. `from` came in an address, so anything else is ignored.
 */
export async function returnTo(
  slug: string,
  from: string | null | undefined,
  requestUrl: string,
): Promise<{ url: (path: string) => URL; from?: string }> {
  const at = from ? await matchCustomHost(from).catch(() => null) : null;
  if (at?.slug === slug) {
    return { url: (path) => new URL(workspacePath(slug, path), at.origin), from: at.host };
  }
  return { url: (path) => publicUrl(workspaceUrl(slug, path), requestUrl) };
}
