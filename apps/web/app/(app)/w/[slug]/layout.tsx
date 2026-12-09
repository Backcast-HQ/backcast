import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import type { NavItem } from "../../../../lib/nav.ts";
import { requireWorkspace } from "../../../../lib/workspace.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const { workspace, workspaces } = await requireWorkspace(slug);
  const nav: NavItem[] = [
    { href: `/w/${workspace.slug}`, label: "Brands", icon: "brands" },
    { href: `/w/${workspace.slug}/health`, label: "Health", icon: "sync" },
    { href: `/w/${workspace.slug}/settings/members`, label: "Members", icon: "members" },
    { href: `/w/${workspace.slug}/settings/apps`, label: "Apps", icon: "connect" },
    { href: `/w/${workspace.slug}/settings/api-keys`, label: "API keys", icon: "code" },
    {
      href: `/w/${workspace.slug}/settings/notifications`,
      label: "Notifications",
      icon: "bell",
    },
  ];
  return (
    <SignedInShell
      nav={nav}
      context={<WorkspaceSwitcher workspace={workspace} count={workspaces.length} />}
    >
      {children}
    </SignedInShell>
  );
}
