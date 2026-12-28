// Sessions held to one workspace on one host (ADR 0063, migration 0125). Not Better Auth sessions:
// nothing that asks Better Auth who is signed in ever sees one. Found by the cookie's token before
// any workspace is known, so all of it runs as backcast_system.
//
// One counts only for the workspace and the host it was made for, and the lookup takes both: a
// caller can't find a session and forget to check them.
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";
import { auditSummary, writeAudit, type AuditActor, type AuditClient } from "./audit.ts";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { sessions } from "./schema/auth.ts";
import { ssoProviders } from "./schema/sso.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { sessionHandoffs, workspaceSessions } from "./schema/workspace-sessions.ts";
import { retryDeadlock } from "./team.ts";
import { postgresError } from "./tenant.ts";

/** How long one lasts: never renewed, and never past the sign-in it came from. */
export const WORKSPACE_SESSION_DAYS = 14;

/** Who a request with a session's cookie runs as, and the one workspace it opens. */
export interface HeldSession {
  sessionId: string;
  workspaceId: string;
  workspaceSlug: string;
  user: { id: string; email: string; name: string | null };
  /** The identity provider they came through (ADR 0064), or null for a full sign-in's. */
  providerId: string | null;
}

/** Where a session is being used: it opens nothing anywhere else. */
export interface HeldAt {
  /** The host the request is on, lowercase, with no port. */
  host: string;
  /** The workspace that host serves. Null only for the shared host, which serves them all. */
  workspaceId: string | null;
}

export interface WorkspaceSessionStore {
  /**
   * The session a cookie's token names, when it was made for this host and this workspace, hasn't
   * expired, the sign-in it came from is still good, and the person is still a member. Null
   * otherwise, never saying which.
   */
  active(token: string, at: HeldAt): Promise<HeldSession | null>;
  /**
   * Signs out: deletes the sign-in the session came from, full or a provider's, and with it this
   * session and any other that came from it. Returns whose it was, or null when the token names none.
   */
  end(token: string): Promise<{ userId: string } | null>;
  /**
   * Makes the token that starts a session on another host, for the browser whose state cookie there
   * hashes to `stateHash`. Good once, for HANDOFF_SECONDS. Null when the sign-in has ended or
   * the person isn't a member.
   */
  handOff(from: SignInAt, stateHash: string, returnPath: string): Promise<string | null>;
  /**
   * Spends a token, right or wrong, and starts the session it's for: only on the host and for the
   * workspace it was made for, with the asking browser's state, while the sign-in and the membership
   * still stand. One on the workspace's own domain is written to its audit log when `log` says it
   * keeps one. Null otherwise, never saying which. Of two at once, one wins. An identity provider's
   * own answer isn't finished here (SsoSignIns.finish), only spent.
   */
  redeem(
    token: string,
    state: string,
    at: HeldAt & { logged?: "auth.handed_off" },
    options: { client: AuditClient; log: (workspaceId: string) => Promise<boolean> },
  ): Promise<{ token: string; returnPath: string; userId: string } | null>;
}

/** How long a handoff's token works. */
export const HANDOFF_SECONDS = 120;

type Executor = Pick<NodePgDatabase, "select" | "insert" | "delete">;

/** Where a session comes from: exactly one of these. */
export type SignInSource =
  /** A full sign-in on the shared host. */
  | { signInId: string }
  /** An identity provider's answer, just now (ADR 0064). */
  | { providerId: string }
  /** A provider's session on the shared host. */
  | { heldId: string };

/** A member's sign-in, and the host and workspace it's for. */
export type SignInAt = { host: string; workspaceId: string; userId: string } & SignInSource;

interface Source {
  signInId: string | null;
  providerId: string | null;
  parentId: string | null;
}

/**
 * Checks that the sign-in is still good and its person's own, and that they're a member, and holds
 * them until the transaction ends. In the order everything that changes a workspace's people locks
 * (team.ts): the workspace, then the membership, and only then what's this file's own. Removing the
 * person holds the membership and deletes their rows here, so holding one of those first could
 * deadlock with it.
 */
async function holdSignIn(tx: Executor, from: SignInAt): Promise<Source | null> {
  const { userId, workspaceId } = from;
  const [workspace] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for("key share");
  if (!workspace) return null;
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .for("key share");
  if (!member) return null;
  if ("signInId" in from) {
    // Signing out at this moment either waits and then ends what's made here, or is seen now.
    const [signIn] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, from.signInId),
          eq(sessions.userId, userId),
          sql`${sessions.expiresAt} > now()`,
        ),
      )
      .for("key share");
    return signIn ? { signInId: signIn.id, providerId: null, parentId: null } : null;
  }
  let { providerId } = "providerId" in from ? from : { providerId: null };
  let parentId: string | null = null;
  if ("heldId" in from) {
    // Not held itself, which would take a grant to change sessions: the foreign key catches its
    // ending in between (unlessGone).
    const [parent] = await tx
      .select({ id: workspaceSessions.id, providerId: workspaceSessions.providerId })
      .from(workspaceSessions)
      .where(
        and(
          eq(workspaceSessions.id, from.heldId),
          eq(workspaceSessions.workspaceId, workspaceId),
          eq(workspaceSessions.userId, userId),
          // The provider's first one, so a chain is never longer than two.
          isNull(workspaceSessions.parentId),
          sql`${workspaceSessions.expiresAt} > now()`,
        ),
      );
    ({ id: parentId, providerId } = parent ?? { id: null, providerId: null });
  }
  if (!providerId) return null;
  const [provider] = await tx
    .select({ id: ssoProviders.id })
    .from(ssoProviders)
    .where(and(eq(ssoProviders.id, providerId), eq(ssoProviders.workspaceId, workspaceId)))
    .for("key share");
  return provider ? { signInId: null, providerId, parentId } : null;
}

/** What a transaction made, or null if the sign-in it was made from ended meanwhile. */
async function unlessGone<T>(run: Promise<T>): Promise<T | null> {
  try {
    return await run;
  } catch (error) {
    if (postgresError(error)?.code === "23503") return null;
    throw error;
  }
}

/**
 * Starts a session for a member, from a sign-in that is still good, and returns its cookie's token:
 * the only time it exists outside the browser. Null when the sign-in has ended or isn't theirs, or
 * they aren't a member. Call it in a transaction, and before anything else that locks.
 */
export async function startWorkspaceSession(tx: Executor, from: SignInAt): Promise<string | null> {
  const source = await holdSignIn(tx, from);
  if (!source) return null;
  const { userId, workspaceId, host } = from;
  // Their own expired ones here, which nothing else sweeps. The membership held above keeps whoever
  // is removing them from being halfway through deleting the same rows.
  await tx
    .delete(workspaceSessions)
    .where(
      and(
        eq(workspaceSessions.workspaceId, workspaceId),
        eq(workspaceSessions.userId, userId),
        lt(workspaceSessions.expiresAt, sql`now()`),
      ),
    );
  const token = newToken();
  await tx.insert(workspaceSessions).values({
    tokenHash: hashToken(token),
    workspaceId,
    userId,
    host,
    ...source,
    expiresAt: sql`now() + make_interval(days => ${WORKSPACE_SESSION_DAYS})`,
  });
  return token;
}

/** Writes a sign-in to its workspace's audit log, as the person signed in. */
export async function logSignIn(
  tx: Pick<NodePgDatabase, "select"> & Parameters<typeof writeAudit>[0],
  action: "auth.handed_off" | "auth.sso_signed_in",
  workspaceId: string,
  userId: string,
  client: AuditClient,
): Promise<void> {
  const [person] = await tx
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, userId));
  const actor: AuditActor = {
    kind: "user",
    userId,
    name: person?.name ?? null,
    email: person?.email ?? null,
  };
  await writeAudit(tx, { workspaceId, actor }, action, auditSummary(action), [null], client);
}

export function workspaceSessionStore(db: NodePgDatabase): WorkspaceSessionStore {
  const s = workspaceSessions;
  const parent = alias(workspaceSessions, "parent");
  return {
    async active(token, at) {
      if (!isToken(token)) return null;
      const [row] = await db
        .select({
          sessionId: s.id,
          workspaceId: s.workspaceId,
          workspaceSlug: workspaces.slug,
          userId: s.userId,
          email: users.email,
          name: users.name,
          providerId: s.providerId,
        })
        .from(s)
        .leftJoin(sessions, eq(sessions.id, s.signInId))
        .leftJoin(parent, eq(parent.id, s.parentId))
        .innerJoin(
          memberships,
          and(eq(memberships.workspaceId, s.workspaceId), eq(memberships.userId, s.userId)),
        )
        .innerJoin(workspaces, eq(workspaces.id, s.workspaceId))
        .innerJoin(users, eq(users.id, s.userId))
        .where(
          and(
            eq(s.tokenHash, hashToken(token)),
            at.workspaceId === null ? undefined : eq(s.workspaceId, at.workspaceId),
            eq(s.host, at.host),
            sql`${s.expiresAt} > now()`,
            // The full sign-in it came from, or its provider's session on the shared host, still good.
            or(isNull(s.signInId), sql`${sessions.expiresAt} > now()`),
            or(isNull(s.parentId), sql`${parent.expiresAt} > now()`),
          ),
        );
      if (!row) return null;
      const { userId, email, name, ...session } = row;
      return { ...session, user: { id: userId, email, name: name || null } };
    },
    async end(token) {
      if (!isToken(token)) return null;
      const [held] = await db
        .select({
          id: s.id,
          userId: s.userId,
          signInId: s.signInId,
          parentId: s.parentId,
        })
        .from(s)
        .where(eq(s.tokenHash, hashToken(token)));
      if (!held) return null;
      // Deleting where it came from takes it along, and everything else from there.
      const { signInId } = held;
      await retryDeadlock(async () =>
        signInId
          ? db.delete(sessions).where(eq(sessions.id, signInId))
          : db.delete(s).where(eq(s.id, held.parentId ?? held.id)),
      );
      return { userId: held.userId };
    },
    async handOff(from, stateHash, returnPath) {
      const h = sessionHandoffs;
      // It clears away what of theirs ran out, which a new password may be ending too, in another order.
      const make = () =>
        db.transaction(async (tx) => {
          const source = await holdSignIn(tx, from);
          if (!source) return null;
          const { userId, workspaceId, host } = from;
          // Theirs that ran out unspent, as startWorkspaceSession does.
          await tx
            .delete(h)
            .where(
              and(
                eq(h.workspaceId, workspaceId),
                eq(h.userId, userId),
                lt(h.expiresAt, sql`now()`),
              ),
            );
          const token = newToken();
          await tx.insert(h).values({
            tokenHash: hashToken(token),
            stateHash,
            workspaceId,
            userId,
            host,
            ...source,
            returnPath,
            expiresAt: sql`now() + make_interval(secs => ${HANDOFF_SECONDS})`,
          });
          return token;
        });
      return unlessGone(retryDeadlock(make));
    },
    async redeem(token, state, at, { client, log }) {
      const h = sessionHandoffs;
      if (!isToken(token)) return null;
      // Spent first, and for good, whatever comes of it: a transaction of its own, so what follows
      // can't undo it, and it never holds this row while waiting for the membership.
      const [spent] = await db
        .delete(h)
        .where(eq(h.tokenHash, hashToken(token)))
        .returning({
          stateHash: h.stateHash,
          workspaceId: h.workspaceId,
          userId: h.userId,
          host: h.host,
          signInId: h.signInId,
          parentId: h.parentId,
          returnPath: h.returnPath,
          live: sql<boolean>`${h.expiresAt} > now()`,
        });
      if (!spent?.live || !isToken(state) || hashToken(state) !== spent.stateHash) return null;
      if (spent.host !== at.host) return null;
      if (at.workspaceId !== null && spent.workspaceId !== at.workspaceId) return null;
      const { userId, workspaceId, host, signInId, parentId } = spent;
      const source: SignInSource | null = signInId
        ? { signInId }
        : parentId
          ? { heldId: parentId }
          : null;
      if (!source || !userId) return null;
      // A sign-in on the workspace's domain. From the shared host to the workspace's host under it is
      // the same sign-in going on, and nothing to log.
      const action = at.logged;
      // Asked before the transaction, so a slow host never holds its locks.
      const logs = action !== undefined && (await log(workspaceId));
      const start = () =>
        db.transaction(async (tx) => {
          const session = await startWorkspaceSession(tx, { host, workspaceId, userId, ...source });
          if (!session) return null;
          if (logs) await logSignIn(tx, action, workspaceId, userId, client);
          return { token: session, returnPath: spent.returnPath, userId };
        });
      return unlessGone(retryDeadlock(start));
    },
  };
}
