// Sessions held to one workspace on one host (ADR 0063, migration 0125). Not Better Auth sessions:
// nothing that asks Better Auth who is signed in ever sees one. Found by the cookie's token before
// any workspace is known, so all of it runs as backcast_system.
//
// One counts only for the workspace and the host it was made for, and the lookup takes both: a
// caller can't find a session and forget to check them.
import { and, eq, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { auditSummary, writeAudit, type AuditActor, type AuditClient } from "./audit.ts";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { sessions } from "./schema/auth.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { sessionHandoffs, workspaceSessions } from "./schema/workspace-sessions.ts";

/** How long one lasts: never renewed, and never past the sign-in it came from. */
export const WORKSPACE_SESSION_DAYS = 14;

/** Who a request with a session's cookie runs as, and the one workspace it opens. */
export interface HeldSession {
  sessionId: string;
  workspaceId: string;
  workspaceSlug: string;
  user: { id: string; email: string; name: string | null };
}

/** Where a session is being used: it opens nothing anywhere else. */
export interface HeldAt {
  /** The host the request is on, lowercase, with no port. */
  host: string;
  /** The workspace that host serves. */
  workspaceId: string;
}

export interface WorkspaceSessionStore {
  /**
   * The session a cookie's token names, when it was made for this host and this workspace, hasn't
   * expired, the sign-in it came from is still good, and the person is still a member. Null
   * otherwise, never saying which.
   */
  active(token: string, at: HeldAt): Promise<HeldSession | null>;
  /**
   * Signs out: deletes the sign-in the session came from, and with it this session and any other
   * that came from it. Returns whose it was, or null when the token names none.
   */
  end(token: string): Promise<{ userId: string } | null>;
  /**
   * Makes the token that starts a session on a custom domain, for the browser whose state cookie
   * there hashes to `stateHash`. Good once, for HANDOFF_SECONDS. Null when the sign-in has ended or
   * the person isn't a member.
   */
  handOff(from: SignInAt, stateHash: string, returnPath: string): Promise<string | null>;
  /**
   * Spends a token, right or wrong, and starts the session it's for: only on the host and for the
   * workspace it was made for, with the asking browser's state, while the sign-in and the membership
   * still stand. With `log`, writes it to the workspace's audit log. Null otherwise, never saying
   * which. Of two at once, one wins.
   */
  redeem(
    token: string,
    state: string,
    at: HeldAt,
    options: { client: AuditClient; log: boolean },
  ): Promise<{ token: string; returnPath: string } | null>;
}

/** How long a handoff's token works. */
export const HANDOFF_SECONDS = 120;

type Executor = Pick<NodePgDatabase, "select" | "insert" | "delete">;

/** A member's sign-in on the shared host, and the custom domain it's for. */
export interface SignInAt extends HeldAt {
  userId: string;
  signInId: string;
}

/**
 * Checks that the sign-in is still good and its person's own, and that they're a member, and holds
 * all three until the transaction ends. In the order everything that changes a workspace's people
 * locks (team.ts): the workspace, then the membership, and only then what's this file's own.
 * Removing the person holds the membership and deletes their rows here, so holding one of those
 * first could deadlock with it.
 */
async function holdSignIn(
  tx: Executor,
  { userId, workspaceId, signInId }: SignInAt,
): Promise<boolean> {
  const [workspace] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for("key share");
  if (!workspace) return false;
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .for("key share");
  if (!member) return false;
  // Signing out at this moment either waits and then ends what's made here, or is seen now.
  const [signIn] = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, signInId),
        eq(sessions.userId, userId),
        sql`${sessions.expiresAt} > now()`,
      ),
    )
    .for("key share");
  return signIn !== undefined;
}

/**
 * Starts a session for a member, from a sign-in that is still good, and returns its cookie's token:
 * the only time it exists outside the browser. Null when the sign-in has ended or isn't theirs, or
 * they aren't a member. Call it in a transaction, and before anything else that locks.
 */
export async function startWorkspaceSession(tx: Executor, from: SignInAt): Promise<string | null> {
  if (!(await holdSignIn(tx, from))) return null;
  const { userId, workspaceId, host, signInId } = from;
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
    signInId,
    expiresAt: sql`now() + make_interval(days => ${WORKSPACE_SESSION_DAYS})`,
  });
  return token;
}

export function workspaceSessionStore(db: NodePgDatabase): WorkspaceSessionStore {
  const s = workspaceSessions;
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
        })
        .from(s)
        .innerJoin(sessions, eq(sessions.id, s.signInId))
        .innerJoin(
          memberships,
          and(eq(memberships.workspaceId, s.workspaceId), eq(memberships.userId, s.userId)),
        )
        .innerJoin(workspaces, eq(workspaces.id, s.workspaceId))
        .innerJoin(users, eq(users.id, s.userId))
        .where(
          and(
            eq(s.tokenHash, hashToken(token)),
            eq(s.workspaceId, at.workspaceId),
            eq(s.host, at.host),
            sql`${s.expiresAt} > now()`,
            sql`${sessions.expiresAt} > now()`,
          ),
        );
      if (!row) return null;
      const { userId, email, name, ...session } = row;
      return { ...session, user: { id: userId, email, name: name || null } };
    },
    async end(token) {
      if (!isToken(token)) return null;
      const from = db
        .select({ id: s.signInId })
        .from(s)
        .where(eq(s.tokenHash, hashToken(token)));
      const [gone] = await db
        .delete(sessions)
        .where(eq(sessions.id, sql`(${from})`))
        .returning({ userId: sessions.userId });
      return gone ?? null;
    },
    async handOff(from, stateHash, returnPath) {
      const h = sessionHandoffs;
      return db.transaction(async (tx) => {
        if (!(await holdSignIn(tx, from))) return null;
        const { userId, workspaceId, host, signInId } = from;
        // Theirs that ran out unspent, as startWorkspaceSession does.
        await tx
          .delete(h)
          .where(
            and(eq(h.workspaceId, workspaceId), eq(h.userId, userId), lt(h.expiresAt, sql`now()`)),
          );
        const token = newToken();
        await tx.insert(h).values({
          tokenHash: hashToken(token),
          stateHash,
          workspaceId,
          userId,
          host,
          signInId,
          returnPath,
          expiresAt: sql`now() + make_interval(secs => ${HANDOFF_SECONDS})`,
        });
        return token;
      });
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
          returnPath: h.returnPath,
          live: sql<boolean>`${h.expiresAt} > now()`,
        });
      if (!spent?.live || !isToken(state) || hashToken(state) !== spent.stateHash) return null;
      if (spent.host !== at.host || spent.workspaceId !== at.workspaceId) return null;
      return db.transaction(async (tx) => {
        const session = await startWorkspaceSession(tx, spent);
        if (!session) return null;
        if (log) {
          const [person] = await tx
            .select({ name: users.name, email: users.email })
            .from(users)
            .where(eq(users.id, spent.userId));
          const actor: AuditActor = {
            kind: "user",
            userId: spent.userId,
            name: person?.name ?? null,
            email: person?.email ?? null,
          };
          const summary = auditSummary("auth.handed_off");
          const context = { workspaceId: spent.workspaceId, actor };
          await writeAudit(tx, context, "auth.handed_off", summary, [null], client);
        }
        return { token: session, returnPath: spent.returnPath };
      });
    },
  };
}
