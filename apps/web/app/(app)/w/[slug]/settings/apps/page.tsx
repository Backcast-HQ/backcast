import { permanentRedirect } from "next/navigation";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

/**
 * Where Integrations was, as Apps (renamed at EJ's request, 2026-12-16). An old bookmark or link
 * lands on Integrations; the browser keeps a `#<row>` on the way, so it still opens that row. The
 * Integrations page checks who may see it.
 */
export default async function OldAppsPage({ params }: PageProps<"/w/[slug]/settings/apps">) {
  const { slug } = await params;
  permanentRedirect(workspacePath(slug, "/settings/integrations"));
}
