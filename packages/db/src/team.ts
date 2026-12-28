// A workspace's people: its members and the invitations out to new ones. Every function here runs
// inside the workspace (withMember), under RLS; the caller decides which roles may call it.
// Accepting an invitation happens before the person is a member, so it's in system.ts.
//
// Everything that changes a workspace's people locks rows in one order, so no two of them can each
// hold what the other waits for:
//
//   1. the workspace: `for key share` here (lockWorkspace), as a new row naming it takes anyway, and
//      `for no key update` to accept an invitation; a purge and a deletion wait for either
//   2. memberships: every owner by user id, when one may stop being one, then the person's
//   3. their API keys, then their share links
//   4. the address being invited, or signing in to join (lockInvitee)
//   5. invitations, all that will be changed at once, by id
//
// setMemberAccess, removeMember, createInvitation, reissueInvitation, revokeInvitation and
// acceptInvitation (system.ts) keep to it, and so does withMember's `hold` (tenant.ts), which takes
// 1 and 2 before anything's made. Take a lock out of order and an owner's change can be made to
// fail by someone who only holds a link. retryDeadlock is for what's left: rows outside this list.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { auditActorIs, auditing, recordAudit, type AuditTarget } from "./audit.ts";
import { apiKeys } from "./schema/api-keys.ts";
import { invitationBrands, invitations, type InvitationRole } from "./schema/invitations.ts";
import { shareLinks } from "./schema/share-links.ts";
import {
  brands,
  membershipBrands,
  memberships,
  users,
  workspaces,
  type MembershipRole,
} from "./schema/tenancy.ts";
import { postgresError, type Membership, type ScopedTx } from "./tenant.ts";

/** How long an invitation link works. */
export const INVITATION_DAYS = 7;

/** A brand someone is held to, as the members page names it. */
export interface ScopeBrand {
  id: string;
  name: string;
  archived: boolean;
}

export interface Member {
  userId: string;
  name: string | null;
  email: string;
  role: MembershipRole;
  /** The brands they're held to, by name (ADR 0060); null for every brand, empty for none. */
  brands: ScopeBrand[] | null;
  joinedAt: Date;
  /** When they last used the workspace, to the hour; null: not yet (migration 0060). */
  lastActiveAt: Date | null;
}

export interface OpenInvitation {
  id: string;
  email: string;
  role: InvitationRole;
  /** The brands it gives, by name; null for every brand. */
  brands: ScopeBrand[] | null;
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

/** Thrown for a role and brands that don't go together: owners and admins have every brand, clients never. */
export class ScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScopeError";
  }
}

/** Whether a role can be held to some of the workspace's brands (ADR 0060). */
export const canBeScoped = (role: MembershipRole): boolean =>
  role === "member" || role === "client";

/** How long a change to someone's access waits for a row before it gives up. */
const LOCK_TIMEOUT_MS = 2_000;

/**
 * Step 1 of the locks (top of this file). With `short`, for a change to someone's access, no later
 * lock is waited for longer than LOCK_TIMEOUT_MS: what's being made one after another by someone
 * whose access is being taken away can't hold that up.
 */
async function lockWorkspace(tx: ScopedTx, short = false): Promise<void> {
  if (short) {
    await tx.execute(sql`select set_config('lock_timeout', ${String(LOCK_TIMEOUT_MS)}, true)`);
  }
  await tx.execute(sql`select 1 from workspaces where id = app_workspace_id() for key share`);
}

/** Step 2, for whoever an invitation is from: the row its foreign key locks as it's made. */
async function lockInviter(tx: ScopedTx, userId: string): Promise<void> {
  await tx.execute(sql`
    select 1 from memberships
    where workspace_id = app_workspace_id() and user_id = ${userId} for key share`);
}

/**
 * Step 4: one at a time for an address in a workspace, between making it an invitation and letting it
 * in on an identity provider's word (sso-sign-in.ts), which goes by its latest invitation. Their holds
 * on the workspace don't keep each other out, and a row lock can't wait for a row that isn't there
 * yet. Read what it guards in a statement after this one, or it's from before the wait.
 */
export async function lockInvitee(
  tx: Pick<ScopedTx, "execute">,
  workspaceId: string,
  email: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`invitee:${workspaceId}:${email}`}, 0))`,
  );
}

/** Runs a transaction, and once more if Postgres ended it to break a deadlock, which undid it. */
export async function retryDeadlock<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (postgresError(error)?.code !== "40P01") throw error;
    return run();
  }
}

/** Whether a change failed for want of a lock, so nothing was changed and it can be tried again. */
export function isLockFailure(error: unknown): boolean {
  const code = postgresError(error)?.code;
  return code === "40P01" || code === "55P03";
}

/** The brand ids without repeats, or null for every brand, once they fit the role. */
function checkScope(role: MembershipRole, brandIds: readonly string[] | null): string[] | null {
  if (brandIds === null) {
    if (role === "client") throw new ScopeError("a client is given brands, never every one");
    return null;
  }
  if (!canBeScoped(role)) throw new ScopeError(`a workspace's ${role} has every brand`);
  return [...new Set(brandIds)];
}

const SCOPE_BRAND = {
  id: brands.id,
  name: brands.name,
  archived: sql<boolean>`${brands.archivedAt} is not null`,
};

/**
 * The workspace's members: owners first, then admins, then members, then clients, each by name. Someone held to
 * some brands gets only the people with every brand and those who share one of theirs, named with
 * the shared brands alone: RLS leaves out the rest.
 */
export async function listMembers(tx: ScopedTx): Promise<Member[]> {
  const people = await tx
    .select({
      userId: memberships.userId,
      name: users.name,
      email: users.email,
      role: memberships.role,
      allBrands: memberships.allBrands,
      joinedAt: memberships.createdAt,
      lastActiveAt: memberships.lastActiveAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .orderBy(
      sql`case ${memberships.role} when 'owner' then 0 when 'admin' then 1 when 'member' then 2 else 3 end`,
      asc(sql`coalesce(${users.name}, ${users.email})`),
      asc(users.email),
    );
  const scopes = await tx
    .select({ of: membershipBrands.userId, ...SCOPE_BRAND })
    .from(membershipBrands)
    .innerJoin(brands, eq(brands.id, membershipBrands.brandId))
    .orderBy(asc(brands.name), asc(brands.id));
  return people.map(({ allBrands, ...p }) => ({
    ...p,
    brands: allBrands ? null : brandsOf(scopes, p.userId),
  }));
}

const brandsOf = (rows: (ScopeBrand & { of: string })[], of: string): ScopeBrand[] =>
  rows.filter((r) => r.of === of).map(({ id, name, archived }) => ({ id, name, archived }));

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
    .orderBy(memberships.userId)
    .for("update");
  // There's always one: none locked means the policies hid them, not that there's none to keep.
  if (owners.length === 0) throw new Error("the workspace's owners couldn't be locked");
  if (owners.length === 1 && owners[0]?.userId === userId) throw new LastOwnerError();
}

/**
 * Changes a member's role, and nothing else: a member or client stays held to the brands they were,
 * and an owner or admin gets every brand. Someone made a client keeps none that are archived, which
 * nobody has chosen to show them. Someone who may no longer invite loses the invitations they sent
 * (setMemberAccess). False if they aren't a member. Throws LastOwnerError, and ScopeError for making
 * someone with every brand a client: setMemberAccess names their brands.
 */
export async function setMemberRole(
  tx: ScopedTx,
  userId: string,
  role: MembershipRole,
  now = new Date(),
): Promise<boolean> {
  let scope = canBeScoped(role) ? ((await getMembership(tx, userId))?.brandIds ?? null) : null;
  if (scope && role === "client" && (await memberRole(tx, userId)) !== "client") {
    const archived = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(and(inArray(brands.id, scope), isNotNull(brands.archivedAt)));
    scope = scope.filter((id) => !archived.some((b) => b.id === id));
  }
  return (await setMemberAccess(tx, userId, { role, brandIds: scope }, now)) !== null;
}

/** A member's role and the brands they're held to, archived ones too; null if they aren't one. */
export async function getMembership(tx: ScopedTx, userId: string): Promise<Membership | null> {
  const [row] = await tx
    .select({ role: memberships.role, allBrands: memberships.allBrands })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  if (!row) return null;
  if (row.allBrands) return { role: row.role, brandIds: null };
  const rows = await tx
    .select({ id: membershipBrands.brandId })
    .from(membershipBrands)
    .where(eq(membershipBrands.userId, userId));
  return { role: row.role, brandIds: rows.map((r) => r.id) };
}

/**
 * Sets a member's role and brands (ADR 0060): null for every brand, or the only ones they may
 * open, none when the list is empty: exactly those, so one left out is taken away, archived or not.
 * It holds from their next request.
 *
 * In the same transaction, revokes what they made that now reads more than they can: API keys for
 * every brand or one they've lost, and share links to a brand they've lost. Someone whose role can't
 * invite loses the invitations they sent, whatever their brands: one they sent as an admin, to an
 * address of their own, would make them an admin again. An open invitation to them goes too, which
 * could give back what this takes. Someone made a client loses every key and link they made: they're
 * outside the team. The rows stay as the record, as when someone is removed.
 *
 * Null if they aren't a member; otherwise how many of each were revoked. Throws LastOwnerError,
 * and ScopeError for an owner or admin with a list or a client without one. The caller decides who
 * may.
 */
export async function setMemberAccess(
  tx: ScopedTx,
  userId: string,
  access: { role: MembershipRole; brandIds: readonly string[] | null },
  now = new Date(),
): Promise<MemberAccess | null> {
  const brandIds = checkScope(access.role, access.brandIds);
  await lockWorkspace(tx, true);
  if (!(await lockMember(tx, userId, access.role !== "owner"))) return null;
  const current = await getMembership(tx, userId);
  if (!current) return null;
  // Out with the old list first: the table refuses an owner or admin who isn't given every brand.
  await tx.delete(membershipBrands).where(eq(membershipBrands.userId, userId));
  const [row] = await tx
    .update(memberships)
    .set({ role: access.role, allBrands: brandIds === null })
    .where(eq(memberships.userId, userId))
    .returning({ workspaceId: memberships.workspaceId });
  if (!row) return null;
  if (brandIds !== null && brandIds.length > 0) {
    await tx
      .insert(membershipBrands)
      .values(brandIds.map((brandId) => ({ workspaceId: row.workspaceId, userId, brandId })));
  }
  const person = await memberTarget(tx, userId);
  if (current.role !== access.role) {
    await recordAudit(tx, "member.role_changed", person, access.role);
  }
  if (!sameScope(current.brandIds, brandIds)) await recordAudit(tx, "member.scope_changed", person);
  const made =
    brandIds === null
      ? NOTHING
      : await revokeMade(tx, userId, now, access.role === "client" ? undefined : brandIds);
  await recordRevoked(tx, made, "access_changed");
  const { sent, to } = await revokeInvites(tx, userId, now, !mayInvite(access.role));
  await recordInvitesRevoked(tx, sent, "role_changed");
  await recordInvitesRevoked(tx, to, "invitee_changed");
  return { apiKeys: made.keys.length, shareLinks: made.links.length, invitations: sent.length };
}

/** Whose role may invite: inviting takes every brand, and a say in who's here. */
const mayInvite = (role: MembershipRole): boolean => role === "owner" || role === "admin";

/** Whether two scopes hold the same brands; null is every brand. */
function sameScope(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((id) => b.includes(id));
}

type Named = { id: string; label: string | null };
/** The keys and links someone made, as revoked: what the audit log names. */
interface Made {
  keys: Named[];
  links: Named[];
}
const NOTHING: Made = { keys: [], links: [] };
type Why = "member_removed" | "access_changed";
type WhyInvite = "member_removed" | "role_changed" | "invitee_changed";

/** Logs each key and link revoked, and why it was. */
async function recordRevoked(tx: ScopedTx, { keys, links }: Made, why: Why): Promise<void> {
  const of = (type: string, rows: Named[]) => rows.map((r) => ({ type, ...r }));
  await recordAudit(tx, "api_key.revoked", of("api_key", keys), why);
  await recordAudit(tx, "share_link.revoked", of("share_link", links), why);
}

async function recordInvitesRevoked(tx: ScopedTx, rows: Named[], why: WhyInvite): Promise<void> {
  const targets = rows.map((r) => ({ type: "invitation", ...r }));
  await recordAudit(tx, "member.invitation_revoked", targets, why);
}

/**
 * Revokes the API keys and share links `userId` made that are still live, expired links too: all of
 * them, or with `keep` only what reads past those brands. The caller logs it (recordRevoked), after
 * what it was revoked for.
 */
async function revokeMade(
  tx: ScopedTx,
  userId: string,
  now: Date,
  keep?: readonly string[],
): Promise<Made> {
  const keys = await tx
    .update(apiKeys)
    .set({ revokedAt: now })
    .where(
      and(
        liveKey(userId),
        keep && keep.length > 0
          ? or(isNull(apiKeys.brandId), notInArray(apiKeys.brandId, [...keep]))
          : undefined,
      ),
    )
    .returning({ id: apiKeys.keyId, label: apiKeys.name });
  const links = await tx
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(
      and(
        liveLink(null, userId),
        keep && keep.length > 0 ? notInArray(shareLinks.brandId, [...keep]) : undefined,
      ),
    )
    .returning({ id: shareLinks.linkId, label: shareLinks.label });
  return { keys, links };
}

/**
 * Revokes the open invitations `userId` sent (with `sent`, expired ones too) and any to their own
 * address, and gives each back for the caller to log. Inviting someone who's in refuses, so there's
 * one to them only from before they joined or from a race; left open, it could bring them back after
 * they're removed, or with the access they had. Call it while they're a member. All are locked at
 * once, by id: one person's sent can be another's to their own address, being revoked too.
 */
async function revokeInvites(
  tx: ScopedTx,
  userId: string,
  now: Date,
  sent: boolean,
): Promise<{ sent: Named[]; to: Named[] }> {
  const [person] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  const toThem = person
    ? and(
        eq(invitations.email, person.email),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      )
    : undefined;
  const which = [sent ? openInvite(null, userId) : undefined, toThem].filter(
    (w) => w !== undefined,
  );
  if (which.length === 0) return { sent: [], to: [] };
  const rows = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(or(...which))
    .orderBy(invitations.id)
    .for("update");
  if (rows.length === 0) return { sent: [], to: [] };
  const revoked = await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      inArray(
        invitations.id,
        rows.map((r) => r.id),
      ),
    )
    .returning({ id: invitations.id, label: invitations.email, by: invitations.invitedBy });
  const named = ({ id, label }: Named) => ({ id, label });
  return {
    sent: revoked.filter((r) => sent && r.by === userId).map(named),
    to: revoked.filter((r) => !(sent && r.by === userId)).map(named),
  };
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
 * Locks a member's row before what they made is revoked, and gives their role: something they're
 * making right now (withMember's `hold`) is finished first, so it's among what's revoked, or waits
 * and finds their new access. Null if they aren't a member. Row level security applies the
 * policies on updating to a lock too, so a row that's there and can't be locked is an error; but not
 * a client's own as they leave, who may change no membership and has made nothing to wait for.
 *
 * Someone who'd stop being an owner (`unowned`) is refused if they're the only one. The owners are
 * locked before the row, in one order whoever is changed, so two owners changing each other wait
 * rather than deadlock.
 */
async function lockMember(
  tx: ScopedTx,
  userId: string,
  unowned: boolean,
): Promise<MembershipRole | null> {
  const before = await memberRole(tx, userId);
  if (unowned && before === "owner") await keepAnOwner(tx, userId);
  const locked = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .for("update");
  const role = locked[0]?.role ?? (await memberRole(tx, userId));
  if (role && role !== "client" && locked.length === 0)
    throw new Error("the membership couldn't be locked");
  // Made an owner since it was read.
  if (unowned && role === "owner" && before !== "owner") await keepAnOwner(tx, userId);
  return role;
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
  await lockWorkspace(tx, true);
  if (!(await lockMember(tx, userId, true))) return null;
  // Read while they're still a member: no one's name shows outside their own workspaces.
  const person = await memberTarget(tx, userId);
  // Before the delete, which sets created_by and invited_by null on everything they made.
  const made = await revokeMade(tx, userId, now);
  const { sent, to } = await revokeInvites(tx, userId, now, true);
  // So the workspace's identity provider can't add them back (ADR 0064). Read before the delete too.
  const left = await tx.execute(
    sql`select record_departure(u.email) from ${users} u where u.id = ${userId}`,
  );
  if (left.rows.length === 0) throw new Error("their leaving couldn't be recorded");
  await tx.delete(memberships).where(eq(memberships.userId, userId));
  await recordAudit(tx, "member.removed", person, auditActorIs(tx, userId) ? "left" : "removed");
  await recordRevoked(tx, made, "member_removed");
  await recordInvitesRevoked(tx, sent, "member_removed");
  await recordInvitesRevoked(tx, to, "invitee_changed");
  return { apiKeys: made.keys.length, shareLinks: made.links.length, invitations: sent.length };
}

/**
 * Makes an invitation and returns its token, the only time it exists outside the link. Inviting an
 * address that already has an open invitation revokes the old one. `brandIds` are the only brands
 * it gives; left out or null, it gives every brand. Throws AlreadyMemberError when someone with
 * that email is already in the workspace, and ScopeError when an admin is given a list.
 */
export async function createInvitation(
  tx: ScopedTx,
  input: {
    workspaceId: string;
    email: string;
    role: InvitationRole;
    brandIds?: readonly string[] | null;
    invitedBy: string;
    now?: Date;
  },
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const brandIds = checkScope(input.role, input.brandIds ?? null);
  const email = input.email.trim().toLowerCase();
  await lockWorkspace(tx);
  await lockInviter(tx, input.invitedBy);
  await lockInvitee(tx, input.workspaceId, email);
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
    allBrands: brandIds === null,
    tokenHash: hashInvitationToken(token),
    invitedBy: input.invitedBy,
    createdAt: now,
    expiresAt,
  });
  await addInvitationBrands(tx, input.workspaceId, id, brandIds);
  await recordAudit(
    tx,
    "member.invited",
    { type: "invitation", id, label: email },
    input.role === "member" && brandIds !== null ? "member_scoped" : input.role,
  );
  return { id, token, expiresAt };
}

async function addInvitationBrands(
  tx: ScopedTx,
  workspaceId: string,
  invitationId: string,
  brandIds: readonly string[] | null,
): Promise<void> {
  if (!brandIds || brandIds.length === 0) return;
  await tx
    .insert(invitationBrands)
    .values(brandIds.map((brandId) => ({ workspaceId, invitationId, brandId })));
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
      allBrands: invitations.allBrands,
      createdAt: invitations.createdAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
    .orderBy(sql`${invitations.createdAt} desc`, asc(invitations.email));
  const scoped = rows.filter((r) => !r.allBrands).map((r) => r.id);
  const scopes =
    scoped.length === 0
      ? []
      : await tx
          .select({ of: invitationBrands.invitationId, ...SCOPE_BRAND })
          .from(invitationBrands)
          .innerJoin(brands, eq(brands.id, invitationBrands.brandId))
          .where(inArray(invitationBrands.invitationId, scoped))
          .orderBy(asc(brands.name), asc(brands.id));
  return rows.map(({ allBrands, ...r }) => ({
    ...r,
    brands: allBrands ? null : brandsOf(scopes, r.id),
    expired: r.expiresAt <= now,
  }));
}

/** Revokes an open invitation, so its link stops working. False if there was none open. */
export async function revokeInvitation(tx: ScopedTx, id: string, now = new Date()) {
  await lockWorkspace(tx);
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
 * Sends an open invitation again: revokes it and makes a new one for the same address, role, brands
 * and inviter, with a new link valid for INVITATION_DAYS from `now`, recorded as emailed then by no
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
  await lockWorkspace(tx);
  const [old] = await tx.select().from(invitations).where(open);
  if (!old) return null;
  if (old.invitedBy) await lockInviter(tx, old.invitedBy);
  await lockInvitee(tx, old.workspaceId, old.email);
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
    allBrands: old.allBrands,
    tokenHash: hashInvitationToken(token),
    invitedBy: old.invitedBy,
    createdAt: now,
    expiresAt,
    emailedAt: now,
    emailedBy: null,
  });
  const scope = await tx
    .select({ brandId: invitationBrands.brandId })
    .from(invitationBrands)
    .where(eq(invitationBrands.invitationId, id));
  await addInvitationBrands(
    tx,
    old.workspaceId,
    fresh,
    scope.map((b) => b.brandId),
  );
  await recordAudit(
    tx,
    "member.invited",
    { type: "invitation", id: fresh, label: old.email },
    "resent",
  );
  return { id: fresh, token, expiresAt };
}
