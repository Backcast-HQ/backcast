// The members page's rules: who may do what to whom, and what the invite form accepts. No database
// here, so it's tested on its own and safe in the browser.
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";

export const ROLE_COPY: Record<MembershipRole, { label: string; help: string }> = {
  owner: { label: "Owner", help: "Everything an admin can do, and changes anyone's role." },
  admin: {
    label: "Admin",
    help: "Adds brands, connections, targets and API keys, publishes and shares reports, and invites people.",
  },
  member: {
    label: "Member",
    help: "Sees every brand and report, drafts reports and writes notes. Owners and admins publish reports and make share links.",
  },
  client: {
    label: "Client",
    help: "Reads the dashboards and published reports of the brands you choose, with shared targets and notes. Changes nothing, and never sees connections, settings, drafts or the team.",
  },
};

/** Owners and admins invite people and revoke invitations. */
export const canInvite = (role: MembershipRole) => role === "owner" || role === "admin";

/** Only owners change roles: an admin can't make themselves, or anyone, an owner. */
export const canChangeRoles = (role: MembershipRole) => role === "owner";

/**
 * Who may take whom out: an owner anyone (the database keeps one owner), an admin only members and
 * clients, and anyone themselves, to leave.
 */
export function canRemove(
  actor: { id: string; role: MembershipRole },
  target: { id: string; role: MembershipRole },
): boolean {
  if (actor.id === target.id) return true;
  if (actor.role === "owner") return true;
  return actor.role === "admin" && (target.role === "member" || target.role === "client");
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

/** Owners and admins see when each member was last active. */
export const canSeeActivity = (role: MembershipRole) => role === "owner" || role === "admin";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/**
 * When a member was last active, in words: "Active 3 days ago", or "Not active yet" when they haven't
 * been since it was recorded. The time is kept to the hour, so anything under an hour (or a clock
 * slightly ahead) reads "Active in the last hour".
 */
export function activeAgo(at: Date | null, now: Date): string {
  if (!at) return "Not active yet";
  const ms = now.getTime() - at.getTime();
  if (ms < HOUR_MS) return "Active in the last hour";
  if (ms < DAY_MS) return `Active ${plural(Math.floor(ms / HOUR_MS), "hour")} ago`;
  const days = Math.floor(ms / DAY_MS);
  if (days < 60) return `Active ${plural(days, "day")} ago`;
  if (days < 365) return `Active ${plural(Math.floor(days / 30), "month")} ago`;
  return "Active over a year ago";
}

/** What a member made that works without their sign-in (MemberAccess in @backcast/db). */
export interface AccessToRevoke {
  apiKeys: number;
  shareLinks: number;
  invitations: number;
}

/**
 * What removing someone, or leaving, also revokes, in words for the confirmation: "2 API keys and
 * 3 share links they made will stop working." Null when there's nothing.
 */
export function accessEnding(access: AccessToRevoke | undefined, self: boolean): string | null {
  if (!access) return null;
  const parts = [
    access.apiKeys > 0 ? plural(access.apiKeys, "API key") : null,
    access.shareLinks > 0 ? plural(access.shareLinks, "share link") : null,
    access.invitations > 0 ? plural(access.invitations, "invitation") : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const list =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list} ${self ? "you" : "they"} made will stop working.`;
}
