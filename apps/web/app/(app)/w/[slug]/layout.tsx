import { listBrands } from "@backcast/db";
import { BrandNav } from "../../../../components/brand-nav.tsx";
import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { ReadOnlyBanner } from "../../../../components/read-only-banner.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import { aiEnabled } from "../../../../lib/ai-forms.ts";
import { reportBuilderEnabled } from "../../../../lib/report-builder.ts";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { workspaceAccess } from "../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl, workspacePath } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { workspace, workspaces } = ctx;
  const [links, access, brands] = await Promise.all([
    workspaceLinks(workspace, workspace.role),
    workspaceAccess(workspace.id, workspace.slug),
    // The switcher lists the brands this person can open: listBrands reads under RLS, in the
    // workspace, after the membership check.
    inWorkspace(ctx, (tx) => listBrands(tx)),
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
      sections={
        <BrandNav
          brands={brands.map((b) => ({
            id: b.id,
            name: b.name,
            href: workspacePath(workspace.slug, `/b/${b.id}`),
          }))}
          flags={{ reports: reportBuilderEnabled() }}
          allHref={workspacePath(workspace.slug)}
        />
      }
    >
      {access.mode === "read_only" ? <ReadOnlyBanner access={access} /> : null}
      {children}
    </SignedInShell>
  );
}
