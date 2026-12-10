import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { ReadOnlyBanner } from "../../../../components/read-only-banner.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import { aiEnabled } from "../../../../lib/ai-forms.ts";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { workspaceAccess } from "../../../../lib/workspace-access.ts";
import { requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const { workspace, workspaces } = await requireWorkspace(slug);
  const [links, access] = await Promise.all([
    workspaceLinks(workspace, workspace.role),
    workspaceAccess(workspace.id, workspace.slug),
  ]);
  return (
    <SignedInShell
      nav={workspaceNav(workspace.slug, links, { ai: aiEnabled() })}
      context={
        <WorkspaceSwitcher
          workspace={workspace}
          count={workspaces.length}
          href={sharedUrl("/?all")}
        />
      }
    >
      {access.mode === "read_only" ? <ReadOnlyBanner access={access} /> : null}
      {children}
    </SignedInShell>
  );
}
