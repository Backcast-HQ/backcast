// A workspace's people: its members and the invitations out to new ones. Every function here runs
// inside the workspace (withMember), under RLS; the caller decides which roles may call it.
// Accepting an invitation happens before the person is a member, so it's in system.ts.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import { invitations, type InvitationRole } from "./schema/invitations.ts";
import { memberships, users, type MembershipRole } from "./schema/tenancy.ts";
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

/** Changes a member's role. False if they aren't a member. Throws LastOwnerError. */
export async function setMemberRole(
  tx: ScopedTx,
  userId: string,
  role: MembershipRole,
): Promise<boolean> {
  const current = await memberRole(tx, userId);
  if (!current) return false;
  if (current === role) return true;
  if (current === "owner") await keepAnOwner(tx, userId);
  await tx.update(memberships).set({ role }).where(eq(memberships.userId, userId));
  return true;
}

/** Takes someone out of the workspace. False if they weren't in it. Throws LastOwnerError. */
export async function removeMember(tx: ScopedTx, userId: string): Promise<boolean> {
  const current = await memberRole(tx, userId);
  if (!current) return false;
  if (current === "owner") await keepAnOwner(tx, userId);
  await tx.delete(memberships).where(eq(memberships.userId, userId));
  return true;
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
    .returning({ id: invitations.id });
  return rows.length > 0;
}
