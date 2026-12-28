// Sessions held to one workspace on one host (ADR 0063, migration 0125). Not Better Auth sessions:
// nothing that asks Better Auth who is signed in ever sees one. Found by the cookie's token before
// any workspace is known, so all of it runs as backcast_system.
//
// One counts only for the workspace and the host it was made for, and the lookup takes both: a
// caller can't find a session and forget to check them.
import { and, eq, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { sessions } from "./schema/auth.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { workspaceSessions } from "./schema/workspace-sessions.ts";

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
}

type Executor = Pick<NodePgDatabase, "select" | "insert" | "delete">;

/**
 * Starts a session for a member, from a sign-in that is still good, and returns its cookie's token:
 * the only time it exists outside the browser. Null when the sign-in has ended or isn't theirs, or
 * they aren't a member. Call it in a transaction: it holds the sign-in until the session is saved.
 */
export async function startWorkspaceSession(
  tx: Executor,
  { userId, workspaceId, host, signInId }: HeldAt & { userId: string; signInId: string },
): Promise<string | null> {
  // In the order everything that changes a workspace's people locks (team.ts): the workspace, then
  // the membership, and only then what's this file's own. Removing the person holds the membership
  // and deletes their sessions, so holding one of those first could deadlock with it.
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
  // Held too, so signing out at this moment either waits and then ends this, or is seen here.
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
  if (!signIn) return null;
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
  };
}
