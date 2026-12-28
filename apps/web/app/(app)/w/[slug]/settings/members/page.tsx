import {
  listBrands,
  listInvitations,
  listMembers,
  memberAccess,
  MEMBERSHIP_ROLES,
  type ScopeBrand,
} from "@backcast/db";
import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { InviteButton } from "../../../../../../components/invite-form.tsx";
import { NewBadge, NewMarksProvider } from "../../../../../../components/new-marks.tsx";
import { isClient } from "../../../../../../lib/clients.ts";
import { hidesPeople, visibleMembers } from "../../../../../../lib/demo-privacy.ts";
import { canSendEmail } from "../../../../../../lib/email.ts";
import { AccessForm, RemoveForm, RoleForm } from "../../../../../../components/member-controls.tsx";
import { formatKeyTime } from "../../../../../../lib/api-keys.ts";
import { memberScopesOffered } from "../../../../../../lib/plugins.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import {
  accessEnding,
  accessNarrowing,
  activeAgo,
  brandChoices,
  canChangeRoles,
  canInvite,
  canRemove,
  canSeeActivity,
  ROLE_COPY,
} from "../../../../../../lib/members.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../lib/workspace.ts";
import {
  changeAccess,
  changeRole,
  inviteMember,
  removeFromWorkspace,
  revokeInvite,
} from "./actions.ts";
import { ButtonForm } from "../../../../../../components/action-forms.tsx";

export async function generateMetadata({
  params,
}: PageProps<"/w/[slug]/settings/members">): Promise<Metadata> {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug).catch(() => null);
  // A client's page is their own, and named so in the menu.
  return { title: ctx && isClient(ctx.workspace.role) ? "Your access" : "Members" };
}

/**
 * The workspace's people. Owners and admins invite by email, in a dialog that shows the link to
 * send once; the new invitation is marked New under "Waiting to join". Owners change
 * roles, and with a host that offers it, brands (ADR 0060); owners remove anyone, admins remove members, and anyone can leave. Everyone sees the list,
 * but for a member of the demo workspace, who sees only themselves (lib/demo-privacy.ts). Owners and
 * admins also see when each member was last active. Removing someone, or leaving, revokes the API
 * keys, share links and invitations they made, and the confirmation says how many.
 */
export default async function MembersPage({ params }: PageProps<"/w/[slug]/settings/members">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  if (isClient(ctx.workspace.role)) return <ClientAccess ctx={ctx} />;
  const locale = pickLocale((await headers()).get("accept-language"));
  // Asked outside the transaction, and only for someone it shows a form.
  const offered = canInvite(ctx.workspace.role) && (await memberScopesOffered(ctx.workspace));
  const { members, invitations, access, brands, role } = await inWorkspace(
    ctx,
    async (tx, role) => ({
      members: visibleMembers(
        await listMembers(tx),
        ctx.user.id,
        hidesPeople(ctx.workspace.id, role),
      ),
      invitations: canInvite(role) ? await listInvitations(tx) : [],
      // What removing each person also revokes, for the confirmation.
      access: await memberAccess(tx),
      // The brands someone can be given (ADR 0060).
      brands: canInvite(role) ? (await listBrands(tx)).map(({ id, name }) => ({ id, name })) : [],
      role,
    }),
  );
  const me = { id: ctx.user.id, role };
  // Real time, not the pinned demo clock: this is when people used the app.
  const now = new Date();
  // The only owner can't leave or be removed: offering it would only fail.
  const owners = members.filter((m) => m.role === "owner").length;
  const removable = (m: (typeof members)[number]) =>
    canRemove(me, { id: m.userId, role: m.role }) && !(m.role === "owner" && owners === 1);

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Members" />
      {canInvite(role) ? null : (
        <p className="text-sm text-text-2">Only owners and admins can invite people.</p>
      )}

      <NewMarksProvider>
        <section aria-labelledby="members-heading" className="flex max-w-xl flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="members-heading" className="text-base font-semibold">
              People ({members.length})
            </h2>
            {canInvite(role) ? (
              <InviteButton
                action={inviteMember.bind(null, ctx.workspace.slug)}
                emails={canSendEmail()}
                brands={offered ? brands : null}
              />
            ) : null}
          </div>
          <ul aria-label="Members" className="flex flex-col gap-3">
            {members.map((m) => {
              const name = m.name ?? m.email;
              const id = `member-${m.userId}`;
              const self = m.userId === me.id;
              return (
                <li key={m.userId}>
                  <Card className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-col">
                        <span className="font-medium break-words">
                          {name}
                          {self ? <span className="font-normal text-muted"> (you)</span> : null}
                        </span>
                        {m.name ? (
                          <span className="text-sm break-all text-text-2">{m.email}</span>
                        ) : null}
                        {m.brands ? <ScopeLine brands={m.brands} /> : null}
                        {canSeeActivity(role) ? (
                          <LastActive
                            at={self && ctx.user.own ? now : m.lastActiveAt}
                            now={now}
                            locale={locale}
                          />
                        ) : null}
                      </div>
                      <Badge>{ROLE_COPY[m.role].label}</Badge>
                    </div>
                    {!canChangeRoles(role) ? null : offered || m.brands ? (
                      <AccessForm
                        action={changeAccess.bind(null, ctx.workspace.slug, m.userId)}
                        role={m.role}
                        roles={MEMBERSHIP_ROLES.filter(
                          (r) => r !== "client" || offered || m.role === "client",
                        )}
                        brands={brandChoices(offered ? brands : [], m.brands)}
                        picked={m.brands?.map((b) => b.id) ?? null}
                        name={name}
                        id={id}
                        warns={accessNarrowing(access.get(m.userId))}
                      />
                    ) : (
                      <RoleForm
                        action={changeRole.bind(null, ctx.workspace.slug, m.userId)}
                        role={m.role}
                        name={name}
                        id={id}
                      />
                    )}
                    {removable(m) ? (
                      <RemoveForm
                        action={removeFromWorkspace.bind(null, ctx.workspace.slug, m.userId)}
                        self={self}
                        name={name}
                        id={id}
                        revokes={accessEnding(access.get(m.userId), self)}
                      />
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>

        {canInvite(role) && invitations.length > 0 ? (
          <section aria-labelledby="invites-heading" className="flex max-w-xl flex-col gap-3">
            <h2 id="invites-heading" className="text-base font-semibold">
              Waiting to join
            </h2>
            <ul aria-label="Invitations" className="flex flex-col gap-3">
              {invitations.map((i) => (
                <li key={i.id}>
                  <Card className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-2">
                        <span data-invite={i.email} tabIndex={-1} className="font-medium break-all">
                          {i.email}
                        </span>
                        <NewBadge mark={i.email} />
                      </span>
                      <span className="text-sm text-text-2">
                        {ROLE_COPY[i.role].label}
                        {i.brands ? ` · ${scopeText(i.brands)}` : ""} ·{" "}
                        {i.expired
                          ? "Link expired: invite them again"
                          : `Link works until ${formatKeyTime(i.expiresAt, locale)}`}
                      </span>
                    </div>
                    <ButtonForm
                      action={revokeInvite.bind(null, ctx.workspace.slug, i.id)}
                      label={
                        <>
                          {i.expired ? "Remove" : "Revoke"}
                          <span className="sr-only"> invitation for {i.email}</span>
                        </>
                      }
                      button={{ variant: "ghost", size: "sm" }}
                    />
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </NewMarksProvider>
    </>
  );
}

/** The brands someone is held to, by name (ADR 0060); an archived one says so. */
function scopeText(brands: readonly ScopeBrand[]): string {
  if (brands.length === 0) return "No brands";
  return brands.map((b) => (b.archived ? `${b.name} (archived)` : b.name)).join(", ");
}

function ScopeLine({ brands }: { brands: readonly ScopeBrand[] }) {
  return (
    <span className="text-sm break-words text-text-2">
      <span className="sr-only">Brands: </span>
      {scopeText(brands)}
    </span>
  );
}

/** A client's own page (ADR 0060): which brands they can open, and leaving. Nobody else is named. */
async function ClientAccess({ ctx }: { ctx: WorkspaceContext }) {
  const brands = await inWorkspace(ctx, (tx) => listBrands(tx), { clients: "read" });
  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Your access" />
      <Card className="flex max-w-xl flex-col gap-3">
        <p className="text-sm text-text-2">
          You&apos;re signed in as {ctx.user.email}. You can read the dashboards and published
          reports of {brands.length > 0 ? "these brands" : "the brands shared with you"}, and change
          nothing in them.
        </p>
        {brands.length > 0 ? (
          <ul aria-label="Your brands" className="flex flex-wrap gap-2">
            {brands.map((b) => (
              <li key={b.id}>
                <Badge>{b.name}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-2">No brands are shared with you yet.</p>
        )}
        <RemoveForm
          action={removeFromWorkspace.bind(null, ctx.workspace.slug, ctx.user.id)}
          self
          name={ctx.user.name ?? ctx.user.email}
          id="you"
        />
      </Card>
    </>
  );
}

/** "Active 3 days ago", with the exact time on hover; written to the hour, so shown to the hour. */
function LastActive({
  at,
  now,
  locale,
}: {
  at: Date | null;
  now: Date;
  locale: string | undefined;
}) {
  const text = activeAgo(at, now);
  if (!at) return <span className="text-sm text-muted">{text}</span>;
  return (
    <time
      dateTime={at.toISOString()}
      title={formatKeyTime(at, locale)}
      className="text-sm text-text-2"
    >
      {text}
    </time>
  );
}
