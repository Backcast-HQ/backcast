import { SettingsTabs } from "../../../../../components/settings-tabs.tsx";
import { isClient } from "../../../../../lib/clients.ts";
import { settingsNav } from "../../../../../lib/workspace-nav.ts";
import { requireWorkspace } from "../../../../../lib/workspace.ts";

/**
 * The workspace's Settings: one item in the menu, its pages a row of tabs above each page. Each
 * page still checks who may see and change what, as it did on its own.
 */
export default async function SettingsLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/settings">) {
  const { slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  return (
    <>
      {isClient(workspace.role) ? null : (
        <SettingsTabs items={settingsNav(workspace.slug, workspace.role)} />
      )}
      {children}
    </>
  );
}
