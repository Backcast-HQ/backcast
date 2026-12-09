import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import type { NavItem } from "../../../../lib/nav.ts";
import { requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl, workspacePath } from "../../../../lib/workspace-hosts.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const { workspace, workspaces } = await requireWorkspace(slug);
  const nav: NavItem[] = [
    { href: workspacePath(workspace.slug), label: "Brands", icon: "brands", root: true },
    { href: workspacePath(workspace.slug, `/health`), label: "Health", icon: "sync" },
    { href: workspacePath(workspace.slug, `/settings/members`), label: "Members", icon: "members" },
    { href: workspacePath(workspace.slug, `/settings/apps`), label: "Apps", icon: "connect" },
    { href: workspacePath(workspace.slug, `/settings/api-keys`), label: "API keys", icon: "code" },
    {
      href: workspacePath(workspace.slug, `/settings/notifications`),
      label: "Notifications",
      icon: "bell",
    },
  ];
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
