// A workspace's people: its members and the invitations out to new ones. Every function here runs
// inside the workspace (withMember), under RLS; the caller decides which roles may call it.
// Accepting an invitation happens before the person is a member, so it's in system.ts.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import { auditActorIs, auditing, recordAudit, type AuditTarget } from "./audit.ts";
import { apiKeys } from "./schema/api-keys.ts";
import { invitations, type InvitationRole } from "./schema/invitations.ts";
import { shareLinks } from "./schema/share-links.ts";
import { memberships, users, workspaces, type MembershipRole } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

/** How long an invitation link works. */
export const INVITATION_DAYS = 7;

export interface Member {
  userId: string;
  name: string | null;
  email: string;
  role: MembershipRole;
  joinedAt: Date;
  /** When they last used the workspace, to the hour; null: not yet (migration 0060). */
  lastActiveAt: Date | null;
}

export interface OpenInvitation {
  id: string;
  email: string;
  role: InvitationRole;
  createdAt: Date;
  expiresAt: Date;
  /** Past its expiry: the link no longer works, but it shows until revoked or replaced. */
  expired: boolean;
}

/** Thrown when a change would leave the workspace without an owner. */
export class LastOwnerError extends Error {
  constructor() {
    super("a workspace keeps at least one owner");
    this.name = "LastOwnerError";
  }
}

/** Thrown when inviting someone who is already a member. */
export class AlreadyMemberError extends Error {
  constructor() {
    super("already a member of this workspace");
    this.name = "AlreadyMemberError";
  }
}

/** SHA-256 of an invitation token, hex: what the table stores and looks up by. */
export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The workspace's members: owners first, then admins, then members, each by name. */
export async function listMembers(tx: ScopedTx): Promise<Member[]> {
  return tx
    .select({
      userId: memberships.userId,
      name: users.name,
      email: users.email,
      role: memberships.role,
      joinedAt: memberships.createdAt,
      lastActiveAt: memberships.lastActiveAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .orderBy(
      sql`case ${memberships.role} when 'owner' then 0 when 'admin' then 1 else 2 end`,
      asc(sql`coalesce(${users.name}, ${users.email})`),
      asc(users.email),
    );
}

/** The member's role, or null if they aren't one. */
export async function memberRole(tx: ScopedTx, userId: string): Promise<MembershipRole | null> {
  const [row] = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  return row?.role ?? null;
}

/** A member as the audit log names them, read only when there's a log to write to. */
async function memberTarget(tx: ScopedTx, userId: string): Promise<AuditTarget> {
  const [person] = auditing(tx)
    ? await tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, userId))
    : [];
  return { type: "member", id: userId, label: person ? person.name || person.email : null };
}

/**
 * Refuses to let `userId` stop being an owner when they're the only one. The workspace's owner
 * rows are locked first, so two changes at once can't each remove "the other" owner.
 */
async function keepAnOwner(tx: ScopedTx, userId: string): Promise<void> {
  const owners = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(eq(memberships.role, "owner"))
    .for("update");
  if (owners.length === 1 && owners[0]?.userId === userId) throw new LastOwnerError();
}

/**
 * Changes a member's role. Someone made a plain member may no longer invite, so in the same
 * transaction the invitations they sent and nobody has used are revoked, expired ones included: one
 * they sent as an admin, to an address of their own, would make them an admin again. False if they
 * aren't a member. Throws LastOwnerError.
 */
export async function setMemberRole(
  tx: ScopedTx,
  userId: string,
  role: MembershipRole,
  now = new Date(),
): Promise<boolean> {
  const current = await memberRole(tx, userId);
  if (!current) return false;
  if (current === role) return true;
  if (current === "owner") await keepAnOwner(tx, userId);
  await tx.update(memberships).set({ role }).where(eq(memberships.userId, userId));
  await recordAudit(tx, "member.role_changed", await memberTarget(tx, userId), role);
  if (role === "member") {
    const invites = await tx
      .update(invitations)
      .set({ revokedAt: now })
      .where(openInvite(null, userId))
      .returning({ id: invitations.id, label: invitations.email });
    await recordAudit(
      tx,
      "member.invitation_revoked",
      invites.map((i) => ({ type: "invitation", ...i })),
      "role_changed",
    );
  }
  return true;
}

/**
 * What a member made that opens the workspace without their sign-in, still live: API keys (the MCP
 * key too), share links not past their expiry, and invitations not yet accepted or expired.
 * Removing someone, or their leaving, revokes all of it (removeMember).
 */
export interface MemberAccess {
  apiKeys: number;
  shareLinks: number;
  invitations: number;
}

const NO_ACCESS: MemberAccess = { apiKeys: 0, shareLinks: 0, invitations: 0 };

// Each takes `now` to keep to what still works, or null for everything not yet revoked: an expired
// link or invitation is revoked too, so nothing a member made can be brought back after they go
// (an expired invitation can be sent again).
const liveKey = (userId?: string) =>
  and(
    isNull(apiKeys.revokedAt),
    userId ? eq(apiKeys.createdBy, userId) : isNotNull(apiKeys.createdBy),
  );
const liveLink = (now: Date | null, userId?: string) =>
  and(
    isNull(shareLinks.revokedAt),
    now ? or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)) : undefined,
    userId ? eq(shareLinks.createdBy, userId) : isNotNull(shareLinks.createdBy),
  );
const openInvite = (now: Date | null, userId?: string) =>
  and(
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
    now ? gt(invitations.expiresAt, now) : undefined,
    userId ? eq(invitations.invitedBy, userId) : isNotNull(invitations.invitedBy),
  );

/** Each member's live access (MemberAccess), by user id; a member with none isn't in the map. */
export async function memberAccess(
  tx: ScopedTx,
  now = new Date(),
): Promise<Map<string, MemberAccess>> {
  const n = sql<number>`count(*)::int`;
  const keys = await tx
    .select({ userId: apiKeys.createdBy, n })
    .from(apiKeys)
    .where(liveKey())
    .groupBy(apiKeys.createdBy);
  const links = await tx
    .select({ userId: shareLinks.createdBy, n })
    .from(shareLinks)
    .where(liveLink(now))
    .groupBy(shareLinks.createdBy);
  const invites = await tx
    .select({ userId: invitations.invitedBy, n })
    .from(invitations)
    .where(openInvite(now))
    .groupBy(invitations.invitedBy);
  const out = new Map<string, MemberAccess>();
  const add = (rows: { userId: string | null; n: number }[], field: keyof MemberAccess) => {
    for (const r of rows) {
      if (r.userId) out.set(r.userId, { ...(out.get(r.userId) ?? NO_ACCESS), [field]: r.n });
    }
  };
  add(keys, "apiKeys");
  add(links, "shareLinks");
  add(invites, "invitations");
  return out;
}

/**
 * Takes someone out of the workspace, removed or leaving, and in the same transaction revokes their
 * API keys (the MCP key too), share links and invitations not yet accepted, expired ones included,
 * keeping the rows as the record: their access ends with their membership, not only their sign-in.
 * Null if they weren't in it; otherwise how many of each were revoked. Throws LastOwnerError.
 */
export async function removeMember(
  tx: ScopedTx,
  userId: string,
  now = new Date(),
): Promise<MemberAccess | null> {
  const current = await memberRole(tx, userId);
  if (!current) return null;
  if (current === "owner") await keepAnOwner(tx, userId);
  // Read while they're still a member: no one's name shows outside their own workspaces.
  const person = await memberTarget(tx, userId);
  // Before the delete, which sets created_by and invited_by null on everything they made.
  const keys = await tx
    .update(apiKeys)
    .set({ revokedAt: now })
    .where(liveKey(userId))
    .returning({ id: apiKeys.keyId, label: apiKeys.name });
  const links = await tx
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(liveLink(null, userId))
    .returning({ id: shareLinks.linkId, label: shareLinks.label });
  const invites = await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(openInvite(null, userId))
    .returning({ id: invitations.id, label: invitations.email });
  await tx.delete(memberships).where(eq(memberships.userId, userId));
  await recordAudit(tx, "member.removed", person, auditActorIs(tx, userId) ? "left" : "removed");
  const of = (type: string, rows: { id: string; label: string | null }[]) =>
    rows.map((r) => ({ type, ...r }));
  await recordAudit(tx, "api_key.revoked", of("api_key", keys), "member_removed");
  await recordAudit(tx, "share_link.revoked", of("share_link", links), "member_removed");
  await recordAudit(tx, "member.invitation_revoked", of("invitation", invites), "member_removed");
  return { apiKeys: keys.length, shareLinks: links.length, invitations: invites.length };
}

/**
 * Makes an invitation and returns its token, the only time it exists outside the link. Inviting an
 * address that already has an open invitation revokes the old one. Throws AlreadyMemberError when
 * someone with that email is already in the workspace.
 */
export async function createInvitation(
  tx: ScopedTx,
  input: {
    workspaceId: string;
    email: string;
    role: InvitationRole;
    invitedBy: string;
    now?: Date;
  },
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const email = input.email.trim().toLowerCase();
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(users.email, email));
  if (member) throw new AlreadyMemberError();
  const now = input.now ?? new Date();
  await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(invitations.email, email),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 86_400_000);
  await tx.insert(invitations).values({
    workspaceId: input.workspaceId,
    id,
    email,
    role: input.role,
    tokenHash: hashInvitationToken(token),
    invitedBy: input.invitedBy,
    createdAt: now,
    expiresAt,
  });
  await recordAudit(tx, "member.invited", { type: "invitation", id, label: email }, input.role);
  return { id, token, expiresAt };
}

/**
 * Records when an invitation was emailed, so it counts toward the hourly email caps; null takes
 * that back, for a send that failed. Set it in the transaction that counted (invitationsSince), so
 * the slot is taken before the lock is let go.
 */
export async function setInvitationEmailed(
  tx: ScopedTx,
  id: string,
  sent: { at: Date; by: string } | null,
) {
  await tx
    .update(invitations)
    .set({ emailedAt: sent?.at ?? null, emailedBy: sent?.by ?? null })
    .where(eq(invitations.id, id));
}

/**
 * How many of the workspace's invitations were emailed since `since`, revoked ones included. Holds the
 * install's invitation lock until the transaction ends, so invitations made at once, in any
 * workspace, count each other: call it before createInvitation, in the same transaction, and
 * make any other count (SystemDatabase.invitationsBy) while the lock is held.
 */
export async function invitationsSince(tx: ScopedTx, since: Date): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('backcast:invitations'))`);
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(invitations)
    .where(gte(invitations.emailedAt, since));
  return row?.n ?? 0;
}

/** Invitations not yet accepted or revoked, newest first. Expired ones are marked. */
export async function listInvitations(tx: ScopedTx, now = new Date()): Promise<OpenInvitation[]> {
  const rows = await tx
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      createdAt: invitations.createdAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
    .orderBy(sql`${invitations.createdAt} desc`, asc(invitations.email));
  return rows.map((r) => ({ ...r, expired: r.expiresAt <= now }));
}

/** Revokes an open invitation, so its link stops working. False if there was none open. */
export async function revokeInvitation(tx: ScopedTx, id: string, now = new Date()) {
  const rows = await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      and(eq(invitations.id, id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)),
    )
    .returning({ id: invitations.id, label: invitations.email });
  const targets = rows.map((r) => ({ type: "invitation", ...r }));
  await recordAudit(tx, "member.invitation_revoked", targets, "revoked");
  return rows.length > 0;
}

/** An open invitation as a resend needs it: who it's for, and the workspace and inviter it names. */
export interface InvitationToResend {
  id: string;
  email: string;
  role: InvitationRole;
  workspaceName: string;
  workspaceSlug: string;
  /** The inviter's name; null when they have none or have left the workspace. */
  inviterName: string | null;
}

/** An invitation not yet accepted or revoked (expired or not), or null. */
export async function openInvitation(tx: ScopedTx, id: string): Promise<InvitationToResend | null> {
  const [row] = await tx
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
      inviterName: users.name,
    })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    .leftJoin(users, eq(users.id, invitations.invitedBy))
    .where(
      and(eq(invitations.id, id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)),
    );
  return row ?? null;
}

/**
 * Sends an open invitation again: revokes it and makes a new one for the same address, role and
 * inviter, with a new link valid for INVITATION_DAYS from `now`, recorded as emailed then by no
 * member (a host's staff sent it). A new row, as inviting again makes, so every send counts
 * toward the hourly email caps (invitationsSince) and the old link stops working. Returns the new
 * invitation's id and token, the only time the token exists outside the link, or null when the
 * invitation isn't open or its address has since joined the workspace. Take the counts
 * (invitationsSince) in the same transaction, first.
 */
export async function reissueInvitation(
  tx: ScopedTx,
  id: string,
  now = new Date(),
): Promise<{ id: string; token: string; expiresAt: Date } | null> {
  const open = and(
    eq(invitations.id, id),
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
  );
  const [old] = await tx.select().from(invitations).where(open);
  if (!old) return null;
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(users.email, old.email));
  if (member) return null;
  // Still open as it's revoked (an accept or a revoke in between leaves nothing to resend).
  const revoked = await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(open)
    .returning({ id: invitations.id });
  if (revoked.length === 0) return null;
  const token = randomBytes(32).toString("base64url");
  const fresh = randomUUID();
  const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 86_400_000);
  await tx.insert(invitations).values({
    workspaceId: old.workspaceId,
    id: fresh,
    email: old.email,
    role: old.role,
    tokenHash: hashInvitationToken(token),
    invitedBy: old.invitedBy,
    createdAt: now,
    expiresAt,
    emailedAt: now,
    emailedBy: null,
  });
  await recordAudit(
    tx,
    "member.invited",
    { type: "invitation", id: fresh, label: old.email },
    "resent",
  );
  return { id: fresh, token, expiresAt };
}
