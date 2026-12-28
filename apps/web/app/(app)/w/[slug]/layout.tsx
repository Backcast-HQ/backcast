import { logoUrl } from "../../../../lib/brand-theme.ts";
import { getAiSettings, listBrands, walkthroughSeen, workspaceDeletion } from "@backcast/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { BrandNav } from "../../../../components/brand-nav.tsx";
import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import { DeletionScheduled } from "../../../../components/deletion-scheduled.tsx";
import { ReadOnlyBanner } from "../../../../components/read-only-banner.tsx";
import { UpdateBanner } from "../../../../components/update-banner.tsx";
import { WorkspaceSwitcher } from "../../../../components/workspace-switcher.tsx";
import { isClient } from "../../../../lib/clients.ts";
import { getDb } from "../../../../lib/db.ts";
import { clientFrame } from "../../../../lib/frame.ts";
import { frameTitle } from "../../../../lib/frame-title.ts";
import { currentOperateAs } from "../../../../lib/operate-as.ts";
import { walkthroughFeatures, walkthroughSteps } from "../../../../lib/walkthrough.ts";
import { currentUpdateNotice } from "../../../../lib/update-notice.ts";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { workspaceAccess } from "../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";
import { currentCustomHost } from "../../../../lib/workspace-session.ts";
import { sharedUrl, workspaceDomain, workspacePath } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";
import { deletionDate } from "../../../../lib/workspace-deletion-copy.ts";

/** In a host's frame (ADR 0063), a client's tabs name whose app it is, not Backcast. */
export async function generateMetadata({ params }: LayoutProps<"/w/[slug]">): Promise<Metadata> {
  const name = await frameTitle((await params).slug);
  return name ? { title: { default: name, template: `%s · ${name}` } } : {};
}

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { workspace, workspaces } = ctx;
  const jar = await cookies();
  const operating = await currentOperateAs();
  const client = isClient(workspace.role);
  // On a custom domain (ADR 0063) this workspace is all there is: no list, no pages of the host's,
  // which know nothing of a sign-in there, and no news of the install.
  const custom = (await currentCustomHost()) !== null;
  const [links, access, { brands, aiModel, deletion }, update, seen, frame] = await Promise.all([
    // The host's links lead to its own pages (billing, for one), which a session as a member
    // never reaches: none in a session, nor a read-only notice's link.
    // Nor does a client (ADR 0060), who has no business with the host.
    operating || client || custom ? [] : workspaceLinks(workspace, workspace.role),
    workspaceAccess(workspace.id, workspace.slug),
    // The switcher lists the brands this person can open: listBrands reads under RLS, in the
    // workspace, after the membership check.
    // The assistant's model, too, for the walkthrough's assistant step.
    inWorkspace(
      ctx,
      async (tx) => ({
        brands: await listBrands(tx),
        aiModel: client ? null : ((await getAiSettings(tx, workspace.id))?.model ?? null),
        // Scheduled for deletion (ADR 0039): every page shows that instead of itself.
        deletion: workspace.deleteAfter ? await workspaceDeletion(tx, workspace.id) : null,
      }),
      { whileLocked: true, clients: "read" },
    ),
    // Owners and admins hear about a newer release (issue #192); members never do.
    // Not in a session as a member: the install's updates are for its own owners and admins.
    operating || custom
      ? null
      : currentUpdateNotice(workspace.role, { cookie: (name) => jar.get(name)?.value }),
    // The walkthrough opens by itself on someone's first visit to a workspace, any workspace,
    // the demo included: it's where most people first look around. Never in a session as a
    // member (ADR 0030), which is support staff looking, not the member.
    ctx.user.own ? walkthroughSeen(getDb().tenant, ctx.user.id) : true,
    client ? clientFrame(workspace.id, workspace.slug) : null,
  ]);
  return (
    <SignedInShell
      nav={workspaceNav(workspace.slug, links, workspace.role)}
      {...(custom ? { home: workspacePath(workspace.slug) } : {})}
      frame={frame && { ...frame, src: workspacePath(workspace.slug, "/frame-logo") }}
      // The walkthrough shows a team how to set a workspace up: none of it is a client's to do.
      {...(client
        ? {}
        : {
            walkthrough: {
              steps: walkthroughSteps({
                role: workspace.role,
                features: walkthroughFeatures({ role: workspace.role, aiModel }),
              }),
              firstVisit: !seen,
            },
          })}
      context={
        <WorkspaceSwitcher
          workspace={workspace}
          count={workspaces.length}
          href={custom ? null : sharedUrl("/?all")}
        />
      }
      sections={
        <BrandNav
          client={client}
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
      {/* The host's message is to the team (its plan, say). A client could change nothing anyway. */}
      {access.mode === "read_only" && !client ? (
        <ReadOnlyBanner
          access={operating || custom ? { mode: access.mode, message: access.message } : access}
        />
      ) : null}
      {update ? <UpdateBanner notice={update} cookieDomain={workspaceDomain()?.domain} /> : null}
      {deletion ? (
        <DeletionScheduled
          slug={workspace.slug}
          name={workspace.name}
          when={deletionDate(deletion.deleteAfter)}
          byHost={deletion.origin === "host"}
          owner={workspace.role === "owner" && !operating}
          userId={ctx.user.id}
        />
      ) : (
        children
      )}
    </SignedInShell>
  );
}
