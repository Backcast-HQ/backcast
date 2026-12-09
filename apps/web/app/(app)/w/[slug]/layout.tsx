import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const { workspace, workspaces } = await requireWorkspace(slug);
  const nav = workspaceNav(workspace.slug, await workspaceLinks(workspace, workspace.role));
  return (
    <SignedInShell
      nav={nav}
      context={
        <WorkspaceSwitcher
          workspace={workspace}
          count={workspaces.length}
          href={sharedUrl("/?all")}
        />
      }
    >
      {children}
    </SignedInShell>
  );
}
