import { logoUrl } from "../../../../lib/brand-theme.ts";
import { listBrands } from "@backcast/db";
import { cookies } from "next/headers";
import { BrandNav } from "../../../../components/brand-nav.tsx";
import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { ReadOnlyBanner } from "../../../../components/read-only-banner.tsx";
import { UpdateBanner } from "../../../../components/update-banner.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import { currentOperateAs } from "../../../../lib/operate-as.ts";
import { currentUpdateNotice } from "../../../../lib/update-notice.ts";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { workspaceAccess } from "../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl, workspaceDomain, workspacePath } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { workspace, workspaces } = ctx;
  const jar = await cookies();
  const operating = await currentOperateAs();
  const [links, access, brands, update] = await Promise.all([
    // The host's links lead to its own pages (billing, for one), which a session as a member
    // never reaches: none in a session, nor a read-only notice's link.
    operating ? [] : workspaceLinks(workspace, workspace.role),
    workspaceAccess(workspace.id, workspace.slug),
    // The switcher lists the brands this person can open: listBrands reads under RLS, in the
    // workspace, after the membership check.
    inWorkspace(ctx, (tx) => listBrands(tx)),
    // Owners and admins hear about a newer release (issue #192); members never do.
    // Not in a session as a member: the install's updates are for its own owners and admins.
    operating
      ? null
      : currentUpdateNotice(workspace.role, { cookie: (name) => jar.get(name)?.value }),
  ]);
  return (
    <SignedInShell
      nav={workspaceNav(workspace.slug, links)}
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
            logo: logoUrl(workspacePath(workspace.slug, `/b/${b.id}`), b.logo),
            logoBackground: b.logoBackground,
          }))}
        />
      }
    >
      {access.mode === "read_only" ? (
        <ReadOnlyBanner
          access={operating ? { mode: access.mode, message: access.message } : access}
        />
      ) : null}
      {update ? <UpdateBanner notice={update} cookieDomain={workspaceDomain()?.domain} /> : null}
      {children}
    </SignedInShell>
  );
}
