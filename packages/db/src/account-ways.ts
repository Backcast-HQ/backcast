// How a person signs in, and what changes when that does (ADR 0065): ending every sign-in they have,
// and an address's owner taking over an account someone else may have made with it. A person's
// account is in no workspace, so all of it runs as backcast_system, inside one transaction the
// caller opens and begins with lockAccount.
//
// Locks, in one order: the account's row, then what team.ts sets down (workspaces, memberships, keys,
// links, invitations), then sign-ins. A new session, membership or way in names the account's row, so
// it waits for lockAccount, or was there first and is seen after it.
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  auditSummary,
  writeAudit,
  type AuditAction,
  type AuditActor,
  type AuditClient,
  type AuditTarget,
} from "./audit.ts";
import { apiKeys } from "./schema/api-keys.ts";
import { accounts, sessions } from "./schema/auth.ts";
import { heldSignIns } from "./schema/held-sign-ins.ts";
import { invitations } from "./schema/invitations.ts";
import { passwordResets } from "./schema/password-resets.ts";
import { shareLinks } from "./schema/share-links.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { sessionHandoffs, workspaceSessions } from "./schema/workspace-sessions.ts";
import type { ScopedTx } from "./tenant.ts";

/** A person's account, with its row held until the transaction ends. */
export interface LockedAccount {
  id: string;
  email: string;
  name: string | null;
  /** Its owner has shown the address is theirs. */
  confirmed: boolean;
  /** An identity provider's sign-in made it (ADR 0064), not somebody. */
  madeByProvider: boolean;
}

/** Finds an account and holds its row. Null if there's none. Always first in the transaction. */
export async function lockAccount(
  tx: ScopedTx,
  by: { userId: string } | { email: string },
): Promise<LockedAccount | null> {
  const [row] = await tx
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      confirmed: users.emailVerified,
      madeByProvider: users.madeByProvider,
    })
    .from(users)
    .where("userId" in by ? eq(users.id, by.userId) : eq(users.email, by.email.toLowerCase()))
    .for("update");
  return row ? { ...row, name: row.name || null } : null;
}

/** An API key or a share link an account made, as its owner is shown it. */
export interface LeftItem {
  id: string;
  /** A name from the data: show it as text. Null for a link with no label. */
  name: string | null;
  workspace: string;
  createdAt: Date;
}

/** What opens a workspace with no sign-in, made by an account and still working. */
export interface LeftBehind {
  apiKeys: LeftItem[];
  shareLinks: LeftItem[];
  invitations: number;
  /** The names of the account's workspaces, whose people and settings are worth a look. */
  workspaces: string[];
}

const madeKey = (userId: string) => and(eq(apiKeys.createdBy, userId), isNull(apiKeys.revokedAt));
const madeLink = (userId: string) =>
  and(eq(shareLinks.createdBy, userId), isNull(shareLinks.revokedAt));
const madeInvite = (userId: string) =>
  and(
    eq(invitations.invitedBy, userId),
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
  );

type Reader = Pick<NodePgDatabase, "select">;

/**
 * What an account made that would outlive its sign-ins, in every workspace. Only for someone who
 * has shown that the account's address is theirs.
 */
export async function leftBehind(db: Reader, userId: string): Promise<LeftBehind> {
  const keys = await db
    .select({
      id: apiKeys.keyId,
      name: apiKeys.name,
      workspace: workspaces.name,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .innerJoin(workspaces, eq(workspaces.id, apiKeys.workspaceId))
    .where(madeKey(userId))
    .orderBy(asc(workspaces.name), asc(apiKeys.createdAt));
  const links = await db
    .select({
      id: shareLinks.linkId,
      name: shareLinks.label,
      workspace: workspaces.name,
      createdAt: shareLinks.createdAt,
    })
    .from(shareLinks)
    .innerJoin(workspaces, eq(workspaces.id, shareLinks.workspaceId))
    .where(
      and(madeLink(userId), or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, sql`now()`))),
    )
    .orderBy(asc(workspaces.name), asc(shareLinks.createdAt));
  const [open] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(invitations)
    .where(and(madeInvite(userId), gt(invitations.expiresAt, sql`now()`)));
  const mine = await db
    .select({ name: workspaces.name })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(workspaces.name));
  return {
    apiKeys: keys,
    shareLinks: links,
    invitations: open?.n ?? 0,
    workspaces: mine.map((w) => w.name),
  };
}

/** The workspaces whose audit log is on, asked before the transaction, and where the change came from. */
export interface AccountLog {
  on: ReadonlySet<string>;
  client: AuditClient;
}

/** The workspaces an account is in, to ask which of them keep a log. */
export async function accountWorkspaces(
  db: Reader,
  userId: string,
): Promise<{ id: string; slug: string }[]> {
  return db
    .select({ id: workspaces.id, slug: workspaces.slug })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId));
}

const actorOf = ({ id, name, email }: LockedAccount): AuditActor => ({
  kind: "user",
  userId: id,
  name,
  email,
});

/**
 * Writes a change to how someone signs in to the log of each of their workspaces that keeps one, in
 * the change's own transaction. `summary` is auditSummary's.
 */
export async function recordAccountChange(
  tx: ScopedTx,
  account: LockedAccount,
  log: AccountLog,
  action: Extract<
    AuditAction,
    "auth.password_changed" | "auth.way_added" | "auth.way_removed" | "auth.account_claimed"
  >,
  summary: string,
): Promise<void> {
  if (log.on.size === 0) return;
  for (const { id } of await accountWorkspaces(tx, account.id)) {
    if (!log.on.has(id)) continue;
    const context = { workspaceId: id, actor: actorOf(account) };
    await writeAudit(tx, context, action, summary, [null], log.client);
  }
}

/**
 * Ends every sign-in a person has, of every kind: Better Auth's, and with each the ones made from it
 * on workspaces' hosts and custom domains (a foreign key); an identity provider's; and any on its way
 * to another host, or held for proof with Google or Microsoft: with that proof given already, it would
 * otherwise still join. Links that would set a new password go too, unless `keepResets`: the caller has
 * ended those (endPasswordResets). A host's session as them (ADR 0030) isn't theirs, and stays.
 */
export async function endSignIns(
  tx: ScopedTx,
  userId: string,
  { keepResets = false }: { keepResets?: boolean } = {},
): Promise<void> {
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  if (!keepResets) await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));
  await tx.delete(workspaceSessions).where(eq(workspaceSessions.userId, userId));
  // These name an address, and no user.
  const address = tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  await tx
    .delete(sessionHandoffs)
    .where(or(eq(sessionHandoffs.userId, userId), eq(sessionHandoffs.ssoEmail, address)));
  await tx.delete(heldSignIns).where(eq(heldSignIns.email, address));
}

/** How many of each a takeover revoked. */
export interface Revoked {
  apiKeys: number;
  shareLinks: number;
  invitations: number;
}

/**
 * Makes an account its address's owner's alone (ADR 0065), for someone who has just shown the address
 * is theirs. Every way in goes and every sign-in ends. In every workspace, each API key and share
 * link it made is revoked, except those in `keep` (ids) that its owner recognized, and so is every
 * unanswered invitation it sent. The address is confirmed. The caller adds the owner's own way in,
 * in the same transaction, which began with lockAccount.
 */
export async function takeOver(
  tx: ScopedTx,
  account: LockedAccount,
  keep: ReadonlySet<string>,
  log: AccountLog,
): Promise<Revoked> {
  const userId = account.id;
  // Something the account is making right now is finished first (withMember's `hold`), and seen below.
  await tx.execute(sql`
    select 1 from workspaces w
    where exists (
      select 1 from memberships m where m.workspace_id = w.id and m.user_id = ${userId}::uuid)
    order by w.id for key share`);
  await tx.execute(sql`
    select 1 from memberships where user_id = ${userId}::uuid order by workspace_id for update`);
  const recognized = sql.param([...keep]);
  const now = sql`now()`;
  const keys = await tx
    .update(apiKeys)
    .set({ revokedAt: now })
    .where(and(madeKey(userId), sql`${apiKeys.keyId} <> all(${recognized}::text[])`))
    .returning({ workspaceId: apiKeys.workspaceId, id: apiKeys.keyId, label: apiKeys.name });
  // Expired ones too, so none can be brought back.
  const links = await tx
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(and(madeLink(userId), sql`${shareLinks.linkId} <> all(${recognized}::text[])`))
    .returning({
      workspaceId: shareLinks.workspaceId,
      id: shareLinks.linkId,
      label: shareLinks.label,
    });
  const open = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(madeInvite(userId))
    .orderBy(invitations.id)
    .for("update");
  const openIds = open.map((i) => i.id);
  const invites = await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(inArray(invitations.id, openIds))
    .returning({
      workspaceId: invitations.workspaceId,
      id: invitations.id,
      label: invitations.email,
    });
  await tx.delete(accounts).where(eq(accounts.userId, userId));
  await endSignIns(tx, userId);
  await confirmAddress(tx, userId);
  const claimed = "auth.account_claimed";
  await recordAccountChange(tx, account, log, claimed, auditSummary(claimed));
  await recordRevoked(tx, account, log, "api_key", keys);
  await recordRevoked(tx, account, log, "share_link", links);
  await recordRevoked(tx, account, log, "invitation", invites);
  return { apiKeys: keys.length, shareLinks: links.length, invitations: invites.length };
}

/** Marks an address as shown to be the account's owner's. */
export async function confirmAddress(tx: ScopedTx, userId: string): Promise<void> {
  await tx
    .update(users)
    .set({ emailVerified: true, updatedAt: sql`now()` })
    .where(and(eq(users.id, userId), eq(users.emailVerified, false)));
}

const REVOKED = {
  api_key: "api_key.revoked",
  share_link: "share_link.revoked",
  invitation: "member.invitation_revoked",
} as const satisfies Record<string, AuditAction>;

async function recordRevoked(
  tx: ScopedTx,
  account: LockedAccount,
  log: AccountLog,
  type: keyof typeof REVOKED,
  rows: { workspaceId: string; id: string; label: string | null }[],
): Promise<void> {
  const targets = new Map<string, AuditTarget[]>();
  for (const { workspaceId, id, label } of rows) {
    if (!log.on.has(workspaceId)) continue;
    targets.set(workspaceId, [...(targets.get(workspaceId) ?? []), { type, id, label }]);
  }
  const action = REVOKED[type];
  for (const [workspaceId, list] of targets) {
    const context = { workspaceId, actor: actorOf(account) };
    await writeAudit(tx, context, action, auditSummary(action, "account_claimed"), list);
  }
}
