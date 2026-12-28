"use server";

import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { createLogger } from "@backcast/core";
import {
  AlreadyMemberError,
  createInvitation,
  getMembership,
  listBrands,
  type MembershipRole,
  setMemberAccess,
  INVITATION_DAYS,
  invitationsSince,
  setInvitationEmailed,
  isLockFailure,
  LastOwnerError,
  retryDeadlock,
  memberRole,
  MEMBERSHIP_ROLES,
  removeMember,
  revokeInvitation,
  setMemberRole,
  listInvitations,
  listMembers,
  type ScopedTx,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  accessEnded,
  accessRefusal,
  canChangeRoles,
  canInvite,
  canRemove,
  type InviteField,
  invitationLink,
  parseAccess,
  parseInvite,
} from "../../../../../../lib/members.ts";
import { getSystemDb } from "../../../../../../lib/db.ts";
import { hidesPeople } from "../../../../../../lib/demo-privacy.ts";
import { canSendEmail, sendEmail } from "../../../../../../lib/email.ts";
import { invitationEmail, sentNothing } from "../../../../../../lib/email-settings.ts";
import { INVITATION_EMAIL_CAP } from "../../../../../../lib/invitation-emails.ts";
import { memberScopesOffered } from "../../../../../../lib/plugins.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { sharedUrl } from "../../../../../../lib/workspace-hosts.ts";
import { invitationBase } from "../../../../../../lib/workspace-links.ts";
import { quoted, short, type ActionResult } from "../../../../../../lib/action-result.ts";

const log = createLogger({ fields: { service: "web", task: "invite" } });

/** What a change to someone's access says when it couldn't be made: nothing was. */
const NOT_SAVED =
  "Nothing was changed: this workspace's people were being changed somewhere else at the same moment. Try again.";

/**
 * Makes a change to someone's access, once more if it's undone to break a deadlock. Null when it
 * still couldn't be made; then nothing was.
 */
async function changePeople<T>(change: () => Promise<T>): Promise<T | null> {
  try {
    return await retryDeadlock(change);
  } catch (error) {
    if (isLockFailure(error)) return null;
    throw error;
  }
}

export interface InviteState extends ActionResult {
  /** The invitation link, shown once. Lives only in this response; never stored or logged. */
  link?: string;
  /** Who it's for, to say which invitation the link is. */
  invited?: string;
  /**
   * "sent": emailed to them. "failed": email is set up but sending failed. "limited": the
   * workspace sent its hourly share of invitation emails. Unset: no email.
   */
  emailed?: "sent" | "failed" | "limited";
  field?: InviteField;
  /** What was typed and picked, kept after an error. */
  email?: string;
  role?: string;
}

export interface MemberActionState extends ActionResult {
  /** What the error is about, when it's one of the form's fields. */
  field?: "role" | "brands";
}

/** What to call someone in the workspace: their name, or their email when they have none. */
async function nameOf(tx: ScopedTx, userId: string): Promise<string> {
  const person = (await listMembers(tx)).find((m) => m.userId === userId);
  return short(person?.name || person?.email || "Someone");
}

const GONE = "They're no longer in this workspace.";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** The brands a form asks for (components/brand-access-fields.tsx); nothing when it has none. */
const brandFields = (form: FormData) => ({
  scope: text(form, "scope"),
  brands: form.getAll("brands").filter((b): b is string => typeof b === "string"),
});

/**
 * Invites someone by email. A server action can be called directly, so the role is checked here,
 * in the same transaction as the insert, not only by hiding the form.
 */
export const inviteMember = workspaceAction(
  asError,
  async function inviteMember(
    slug: string,
    _prev: InviteState,
    form: FormData,
  ): Promise<InviteState> {
    const ctx = await requireWorkspace(slug);
    // Decided before the invitation exists, so nothing after it can fail before the link is shown.
    const emails = canSendEmail();
    const hourAgo = new Date(Date.now() - 3_600_000);
    const typed = { email: text(form, "email"), role: text(form, "role") };
    const access = { ...typed, ...brandFields(form) };
    // Asked outside the transaction: a host may take a while to answer.
    const offered = await memberScopesOffered(ctx.workspace);
    const result = await inWorkspace(
      ctx,
      async (tx, role) => {
        const parsed = parseInvite(access, role);
        if (!parsed.ok) return parsed;
        const refused = accessRefusal(parsed.data, {
          offered,
          current: null,
          brands: parsed.data.brandIds ? (await listBrands(tx)).map((b) => b.id) : [],
        });
        if (refused) return { ok: false as const, field: "brands" as const, error: refused };
        try {
          // Counted before this one, so the cap is how many emails an hour, not one fewer.
          let limited = false;
          if (emails) {
            // Takes the install's invitation lock, so the counts below can't be raced past.
            const workspace = await invitationsSince(tx, hourAgo);
            const install = await getSystemDb().invitationsSince(hourAgo, ctx.user.id);
            limited =
              workspace >= INVITATION_EMAIL_CAP.workspace ||
              install.byUser >= INVITATION_EMAIL_CAP.person ||
              install.all >= INVITATION_EMAIL_CAP.install;
          }
          const made = await createInvitation(tx, {
            workspaceId: ctx.workspace.id,
            invitedBy: ctx.user.id,
            ...parsed.data,
          });
          // Takes its slot under the lock; given back below if the send fails.
          if (emails && !limited)
            await setInvitationEmailed(tx, made.id, { at: new Date(), by: ctx.user.id });
          return {
            ok: true as const,
            id: made.id,
            token: made.token,
            email: parsed.data.email,
            role: parsed.data.role,
            limited,
          };
        } catch (error) {
          if (error instanceof AlreadyMemberError) {
            return {
              ok: false as const,
              field: "email" as const,
              error: `${parsed.data.email} is already in this workspace.`,
            };
          }
          throw error;
        }
      },
      { hold: true },
    );
    if (!result.ok) return { error: result.error, field: result.field, ...typed };
    revalidatePath(`/w/${slug}/settings/members`);
    const link = invitationLink(await invitationBase(ctx.workspace), result.token);
    if (!emails) return { link, invited: result.email };
    if (result.limited) return { link, invited: result.email, emailed: "limited" };
    try {
      await sendEmail(
        invitationEmail({
          to: result.email,
          workspace: ctx.workspace.name,
          // Not their address when they have no name: an address is a domain, which is a link.
          inviter: ctx.user.name?.trim() || "Someone",
          role: result.role,
          link,
          days: INVITATION_DAYS,
        }),
      );
      return { link, invited: result.email, emailed: "sent" };
    } catch (error) {
      // Only the error's class: an SMTP error can echo the message, which holds the link.
      log.warn("invitation email failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
      // Given back only when it surely wasn't sent: refused before the message went (login, DNS,
      // TLS, recipients). A timeout or dropped connection may come after the server took it.
      if (sentNothing(error)) {
        await inWorkspace(ctx, (tx) => setInvitationEmailed(tx, result.id, null)).catch(() => {});
      }
      return { link, invited: result.email, emailed: "failed" };
    }
  },
);

/** Revokes an open invitation, so its link stops working. Owners and admins only. */
export const revokeInvite = workspaceAction(
  asError,
  async function revokeInvite(
    slug: string,
    id: string,
    _prev: ActionResult,
    _form: FormData,
  ): Promise<ActionResult> {
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canInvite(role)) return "forbidden" as const;
      const email = (await listInvitations(tx)).find((i) => i.id === id)?.email;
      return (await revokeInvitation(tx, id)) ? { email } : ("gone" as const);
    });
    if (outcome === "forbidden") {
      return { error: "Only owners and admins can revoke invitations." };
    }
    revalidatePath(`/w/${slug}/settings/members`);
    if (outcome === "gone") {
      return { error: "That invitation isn't open any more: it was accepted or revoked." };
    }
    return {
      done: outcome.email
        ? `Invitation for ${quoted(outcome.email)} revoked.`
        : "Invitation revoked.",
    };
  },
);

/** Changes a member's role. Owners only; a workspace always keeps an owner. */
export const changeRole = workspaceAction(
  asError,
  async function changeRole(
    slug: string,
    userId: string,
    _prev: MemberActionState,
    form: FormData,
  ): Promise<MemberActionState> {
    const ctx = await requireWorkspace(slug);
    const next = text(form, "role");
    const role = MEMBERSHIP_ROLES.find((r) => r === next && r !== "client");
    if (!role) return { error: "Choose owner, admin or member." };
    const outcome = await changePeople(() =>
      inWorkspace(ctx, async (tx, actor) => {
        if (!canChangeRoles(actor)) return "forbidden" as const;
        try {
          return (await setMemberRole(tx, userId, role))
            ? { name: await nameOf(tx, userId) }
            : ("gone" as const);
        } catch (error) {
          if (error instanceof LastOwnerError) return "last_owner" as const;
          throw error;
        }
      }),
    );
    if (outcome === null) return { error: NOT_SAVED };
    if (outcome === "forbidden") return { error: "Only owners can change roles." };
    if (outcome === "last_owner") {
      return { error: "A workspace needs an owner. Make someone else an owner first." };
    }
    revalidatePath(`/w/${slug}`, "layout");
    if (outcome === "gone") return { error: GONE };
    return { done: `${outcome.name} is now ${role === "member" ? "a" : "an"} ${role}.` };
  },
);

const CHANGED_ROLES: readonly MembershipRole[] = MEMBERSHIP_ROLES;

/**
 * Changes a member's role and brands together (ADR 0060), and revokes what they made that then
 * opens more than they can. Owners only; a workspace always keeps an owner. Whether scopes and the
 * client role can be newly given is the host's to say; what someone has can always be made less, or
 * every brand.
 */
export const changeAccess = workspaceAction(
  asError,
  async function changeAccess(
    slug: string,
    userId: string,
    _prev: MemberActionState,
    form: FormData,
  ): Promise<MemberActionState> {
    const ctx = await requireWorkspace(slug);
    const parsed = parseAccess({ role: text(form, "role"), ...brandFields(form) }, CHANGED_ROLES);
    if (!parsed.ok) return { error: parsed.error, field: parsed.field };
    const offered = await memberScopesOffered(ctx.workspace);
    const outcome = await changePeople(() =>
      inWorkspace(ctx, async (tx, actor) => {
        if (!canChangeRoles(actor))
          return { error: "Only owners can change what people can open." };
        const current = await getMembership(tx, userId);
        if (!current) return { error: GONE };
        const brands = (await listBrands(tx)).map((b) => b.id);
        const refused = accessRefusal(parsed.data, { offered, current, brands });
        if (refused) return { error: refused, field: "brands" as const };
        try {
          const revoked = await setMemberAccess(tx, userId, parsed.data);
          if (!revoked) return { error: GONE };
          const saved = `Access for ${await nameOf(tx, userId)} saved.`;
          return { done: [saved, accessEnded(revoked)].filter(Boolean).join(" ") };
        } catch (error) {
          if (error instanceof LastOwnerError) {
            return { error: "A workspace needs an owner. Make someone else an owner first." };
          }
          throw error;
        }
      }),
    );
    if (outcome === null) return { error: NOT_SAVED };
    if (!("error" in outcome)) revalidatePath(`/w/${slug}`, "layout");
    return outcome;
  },
);

/**
 * Takes someone out of the workspace: an owner anyone, an admin only members and clients,
 * and anyone themselves. Someone who leaves goes back to their workspaces.
 */
export const removeFromWorkspace = workspaceAction(
  asError,
  async function removeFromWorkspace(
    slug: string,
    userId: string,
    _prev: MemberActionState,
    _form: FormData,
  ): Promise<MemberActionState> {
    const ctx = await requireWorkspace(slug);
    const outcome = await changePeople(() =>
      inWorkspace(
        ctx,
        async (tx, actorRole) => {
          const targetRole = await memberRole(tx, userId);
          // Where people are hidden, someone who isn't there gets the same answer as someone who is,
          // so the action can't be used to find out who's in the demo.
          if (!targetRole) {
            return hidesPeople(ctx.workspace.id, actorRole)
              ? ("forbidden" as const)
              : ("gone" as const);
          }
          const allowed = canRemove(
            { id: ctx.user.id, role: actorRole },
            { id: userId, role: targetRole },
          );
          if (!allowed) return "forbidden" as const;
          try {
            // Someone leaving goes on to their own workspaces, which needs no name.
            const name = userId === ctx.user.id ? "" : await nameOf(tx, userId);
            await removeMember(tx, userId);
            return { name };
          } catch (error) {
            if (error instanceof LastOwnerError) return "last_owner" as const;
            throw error;
          }
          // Leaving a workspace scheduled for deletion is allowed (the wrapper lets only that by).
        },
        // A client may leave (ADR 0060), and the wrapper lets them ask for nothing else.
        { whileLocked: true, ...(userId === ctx.user.id ? { clients: "write" as const } : {}) },
      ),
    );
    if (outcome === null) return { error: NOT_SAVED };
    if (outcome === "forbidden") return { error: "You can't remove this person." };
    if (outcome === "last_owner") {
      return { error: "A workspace needs an owner. Make someone else an owner first." };
    }
    if (userId === ctx.user.id) redirect(sharedUrl("/?all"));
    revalidatePath(`/w/${slug}`, "layout");
    if (outcome === "gone") return { error: GONE };
    return { done: `${outcome.name} removed from this workspace.` };
  },
  // Leaving (removing yourself) works in a read-only workspace: nobody is stuck in one.
  {
    allowReadOnly: (ctx, _slug, userId) => userId === ctx.user.id,
    // And in one scheduled for deletion (ADR 0039).
    allowLocked: (ctx, _slug, userId) => userId === ctx.user.id,
    allowClients: (ctx, _slug, userId) => userId === ctx.user.id,
  },
);
