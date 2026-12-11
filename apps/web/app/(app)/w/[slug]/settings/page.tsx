import { redirect } from "next/navigation";
import { settingsHome } from "../../../../../lib/workspace-nav.ts";
import { requireWorkspace } from "../../../../../lib/workspace.ts";

/** Settings has no page of its own: it opens on its first tab, Members. */
export default async function SettingsPage({ params }: PageProps<"/w/[slug]/settings">) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  redirect(settingsHome(workspace.slug));
}
