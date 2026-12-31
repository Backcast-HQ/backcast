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
import { FeedbackLink } from "../../../../components/feedback-link.tsx";
import { hostTakesFeedback, offersFeedback } from "../../../../lib/feedback.ts";
import { isClient } from "../../../../lib/clients.ts";
import { getDb } from "../../../../lib/db.ts";
import { clientFrame } from "../../../../lib/frame.ts";
import { frameTitle } from "../../../../lib/frame-title.ts";
import { currentOperateAs } from "../../../../lib/operate-as.ts";
import { walkthroughFeatures, walkthroughSteps } from "../../../../lib/walkthrough.ts";
import { currentUpdateNotice } from "../../../../lib/update-notice.ts";
import { currentCustomHost } from "../../../../lib/workspace-session.ts";
import { workspaceLinks } from "../../../../lib/plugins.ts";
import { workspaceAccess } from "../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";
import { sharedUrl, workspaceDomain, workspacePath } from "../../../../lib/workspace-hosts.ts";
import { workspaceNav } from "../../../../lib/workspace-nav.ts";
import { namedTitle } from "../../../../lib/page-title.ts";
import { deletionDate } from "../../../../lib/workspace-deletion-copy.ts";

/**
 * A workspace's pages name it in the tab, "Health · Acme · Backcast", and a brand's name the brand
 * instead (its own layout). Each page says only its own part. In a host's frame (ADR 0063), a
 * client's tabs name whose app it is, not Backcast.
 */
export async function generateMetadata({ params }: LayoutProps<"/w/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  // Read once per request, with the layout and the page. Not theirs: the page says it's not found.
  const ctx = await requireWorkspace(slug).catch(() => null);
  if (!ctx) return {};
  const frame = await frameTitle(slug);
  return { title: frame ? namedTitle(frame, null) : namedTitle(ctx.workspace.name) };
}

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { workspace, workspaces } = ctx;
  const jar = await cookies();
  const operating = await currentOperateAs();
  const client = isClient(workspace.role);
  // For a sign-in held to this workspace (ADR 0063, 0064) it's all there is: no list, and no news of
  // the install.
  const alone = ctx.user.onlyWorkspace !== null;
  // The host's own pages know one an identity provider started (GET /api/signed-in). A custom domain
  // is the customer's own, and shows nothing of the host.
  const customDomain = (await currentCustomHost()) !== null;
  const [links, access, { brands, aiModel, deletion }, update, seen, frame] = await Promise.all([
    // The host's links lead to its own pages (billing, for one), which a session as a member
    // never reaches: none in a session, nor a read-only notice's link.
    // Nor does a client (ADR 0060), who has no business with the host.
    operating || client || customDomain ? [] : workspaceLinks(workspace, workspace.role),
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
    operating || alone
      ? null
      : currentUpdateNotice(workspace.role, { cookie: (name) => jar.get(name)?.value }),
    // The walkthrough opens by itself on someone's first visit to a workspace, any workspace,
    // the demo included: it's where most people first look around. Never in a session as a
    // member (ADR 0030), which is support staff looking, not the member.
    ctx.user.own ? walkthroughSeen(getDb().tenant, ctx.user.id) : true,
    client ? clientFrame(workspace.id, workspace.slug) : null,
  ]);
  const feedback = await offersFeedback(ctx);
  return (
    <SignedInShell
      nav={workspaceNav(workspace.slug, links, workspace.role)}
      {...(alone ? { home: workspacePath(workspace.slug) } : {})}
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
      {...(feedback
        ? {
            feedback: (
              <FeedbackLink
                slug={workspace.slug}
                ask={hostTakesFeedback() ? workspacePath(workspace.slug, "/send-feedback") : null}
              />
            ),
          }
        : {})}
      context={
        <WorkspaceSwitcher
          workspace={workspace}
          count={workspaces.length}
          href={alone ? null : sharedUrl("/?all")}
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
          access={
            operating || customDomain ? { mode: access.mode, message: access.message } : access
          }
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
