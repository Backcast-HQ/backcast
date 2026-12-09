// The members page's rules: who may do what to whom, and what the invite form accepts. No database
// here, so it's tested on its own and safe in the browser.
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";

export const ROLE_COPY: Record<MembershipRole, { label: string; help: string }> = {
  owner: { label: "Owner", help: "Everything an admin can do, and changes anyone's role." },
  admin: {
    label: "Admin",
    help: "Adds brands, connections, targets and API keys, and invites people.",
  },
  member: { label: "Member", help: "Sees every brand and report, and changes nothing." },
};

/** Owners and admins invite people and revoke invitations. */
export const canInvite = (role: MembershipRole) => role === "owner" || role === "admin";

/** Only owners change roles: an admin can't make themselves, or anyone, an owner. */
export const canChangeRoles = (role: MembershipRole) => role === "owner";

/**
 * Who may take whom out: an owner anyone (the database keeps one owner), an admin only members,
 * and anyone themselves, to leave.
 */
export function canRemove(
  actor: { id: string; role: MembershipRole },
  target: { id: string; role: MembershipRole },
): boolean {
  if (actor.id === target.id) return true;
  if (actor.role === "owner") return true;
  return actor.role === "admin" && target.role === "member";
}

const Invite = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(320)),
  role: z.enum(["admin", "member"]),
});

export type InviteInput = z.infer<typeof Invite>;

export function parseInvite(
  input: { email: string; role: string },
  actor: MembershipRole,
): { ok: true; data: InviteInput } | { ok: false; field: "email" | "role"; error: string } {
  const parsed = Invite.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0] === "role" ? "role" : "email";
    return {
      ok: false,
      field,
      error: field === "email" ? "Enter a valid email address." : "Choose admin or member.",
    };
  }
  if (!canInvite(actor)) {
    return { ok: false, field: "email", error: "Only owners and admins can invite people." };
  }
  return { ok: true, data: parsed.data };
}

/** The link an invitation's token makes, on this install's address. */
export function invitationLink(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/invite/${token}`;
}
