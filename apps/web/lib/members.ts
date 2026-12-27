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
    help: "Reads the dashboards and published reports of their brands, with shared targets and notes. Changes nothing, and never sees connections, settings, drafts or the team.",
  },
};

export type Role = MembershipRole;

/** What a role does, for the person invited: a member held to some brands doesn't see every one. */
export const roleHelp = (role: MembershipRole, allBrands: boolean): string =>
  role === "member" && !allBrands
    ? "Sees the brands they're given and their reports, drafts reports and writes notes. Owners and admins publish reports and make share links."
    : ROLE_COPY[role].help;

/** Whether the brands are a choice for this role (ADR 0060): owners and admins have every one. */
export const hasBrandChoice = (role: MembershipRole): boolean =>
  role === "member" || role === "client";

/** A brand the form can give, by name. */
export interface BrandOption {
  id: string;
  name: string;
  /** Archived: listed only for someone who has it, so it can be taken away. */
  archived?: boolean;
}

/** The brands a form lists for someone: those that can be given, then others they already have. */
export function brandChoices(
  given: readonly BrandOption[],
  had: readonly BrandOption[] | null,
): BrandOption[] {
  return [...given, ...(had ?? []).filter((b) => !given.some((g) => g.id === b.id))];
}

/** The brands ticked once a role is picked: a client starts without the archived ones. */
export function pickedFor(
  role: MembershipRole,
  picked: readonly string[],
  brands: readonly BrandOption[],
): string[] {
  const archived = new Set(brands.filter((b) => b.archived).map((b) => b.id));
  return role === "client" ? picked.filter((id) => !archived.has(id)) : [...picked];
}

/** A role and its brands: null for every one. */
export interface Access {
  role: MembershipRole;
  brandIds: string[] | null;
}

/** What a form posts for them (components/brand-access-fields.tsx). */
export interface AccessInput {
  role: string;
  /** "some" for the brands listed; "all" or nothing for every one. */
  scope?: string | undefined;
  brands?: readonly string[] | undefined;
}

type AccessResult =
  { ok: true; data: Access } | { ok: false; field: "role" | "brands"; error: string };

/** The role and brands a form asks for, for one of `roles`. A client is always given brands. */
export function parseAccess(input: AccessInput, roles: readonly MembershipRole[]): AccessResult {
  const role = roles.find((r) => r === input.role);
  if (!role) return { ok: false, field: "role", error: "Choose a role." };
  if (!hasBrandChoice(role)) return { ok: true, data: { role, brandIds: null } };
  const scope = input.scope || "all";
  if (scope === "all" && role !== "client") return { ok: true, data: { role, brandIds: null } };
  // Anything it can't read is refused, never taken as every brand.
  const ids = z
    .array(z.uuid())
    .max(5_000)
    .safeParse(input.brands ?? []);
  if (!ids.success || (scope !== "some" && scope !== "all")) {
    return { ok: false, field: "brands", error: "Choose brands from the list." };
  }
  if (ids.data.length === 0) {
    return { ok: false, field: "brands", error: "Choose at least one brand." };
  }
  return { ok: true, data: { role, brandIds: [...new Set(ids.data)] } };
}

/**
 * Why access can't be given, or null when it can. Scopes and the client role are offered only when
 * the host says so (memberScopes); without that, someone who has them can still have less, or every
 * brand, and nobody can newly get them. The brands must be ones the workspace has.
 */
export function accessRefusal(
  next: Access,
  opts: { offered: boolean; current: Access | null; brands: readonly string[] },
): string | null {
  if (next.brandIds === null) return null;
  const had = opts.current?.brandIds ?? null;
  if (!opts.offered) {
    const lessOfTheSame =
      had !== null &&
      (next.role !== "client" || opts.current?.role === "client") &&
      next.brandIds.every((b) => had.includes(b));
    if (!lessOfTheSame) return "Choosing someone's brands isn't available in this workspace.";
  }
  const known = new Set([...opts.brands, ...(had ?? [])]);
  return next.brandIds.every((b) => known.has(b)) ? null : "Choose brands from the list.";
}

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
});

/** The roles an invitation gives: an owner is made by an owner, never by invitation. */
export const INVITED_ROLES = ["member", "client", "admin"] as const;

export interface InviteInput {
  email: string;
  role: (typeof INVITED_ROLES)[number];
  /** The only brands it gives; null for every one. */
  brandIds: string[] | null;
}

export type InviteField = "email" | "role" | "brands";

export function parseInvite(
  input: { email: string } & AccessInput,
  actor: MembershipRole,
): { ok: true; data: InviteInput } | { ok: false; field: InviteField; error: string } {
  const parsed = Invite.safeParse(input);
  if (!parsed.success) {
    return { ok: false, field: "email", error: "Enter a valid email address." };
  }
  if (!canInvite(actor)) {
    return { ok: false, field: "email", error: "Only owners and admins can invite people." };
  }
  const access = parseAccess(input, INVITED_ROLES);
  if (!access.ok) return access;
  const { role, brandIds } = access.data;
  return {
    ok: true,
    data: { email: parsed.data.email, role: role as InviteInput["role"], brandIds },
  };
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
  const list = listAccess(access);
  return list && `${list} ${self ? "you" : "they"} made will stop working.`;
}

/**
 * What narrowing someone's brands, or making them a client, may revoke, before it happens. Which of
 * them depends on the brands chosen, so it says the rule. Null when they made nothing.
 */
export function accessNarrowing(access: AccessToRevoke | undefined): string | null {
  const list = listAccess(access);
  return (
    list &&
    `They made ${list}. Any that open more than they can will stop working, as will invitations once they can't invite. A client keeps none.`
  );
}

/** What changing their access did revoke, or null when nothing was. */
export function accessEnded(access: AccessToRevoke): string | null {
  const list = listAccess(access);
  return list && `${list} they made stopped working.`;
}

/** "2 API keys and 3 share links", or null for nothing. */
function listAccess(access: AccessToRevoke | undefined): string | null {
  if (!access) return null;
  const parts = [
    access.apiKeys > 0 ? plural(access.apiKeys, "API key") : null,
    access.shareLinks > 0 ? plural(access.shareLinks, "share link") : null,
    access.invitations > 0 ? plural(access.invitations, "invitation") : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  return parts.length === 1
    ? (parts[0] ?? null)
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
