// When each member last used their workspace (migration 0060). withMember notes it on every
// signed-in page load, server action and API call a person makes, and it's written at most once an
// hour per person and workspace, off the request's path: the write runs in its own short
// transaction that the request never waits for, and a failed write is dropped.
//
// API keys don't count: a key belongs to the workspace, not to a person (its created_by is only who
// made it, and is cleared when they leave), so a script's calls say nothing about anyone. Share
// links don't either: their reader isn't a member, and they never pass through withMember.
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { memberships } from "./schema/tenancy.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

/** last_active_at is written at most this often per person and workspace. */
export const ACTIVE_EVERY_MS = 60 * 60 * 1000;

/** After a failed write, this process tries again no sooner than this. */
const RETRY_MS = 60 * 1000;

/** Past this many people, entries that are due anyway are forgotten. */
const MAX_REMEMBERED = 10_000;

/**
 * Per process: when each workspace and person is next due a write, so most requests skip the
 * database entirely. Other processes keep their own; the conditional UPDATE settles between them.
 */
const nextDue = new Map<string, number>();
const writing = new Set<Promise<void>>();

function remember(key: string, due: number, now: number): void {
  if (nextDue.size >= MAX_REMEMBERED && !nextDue.has(key)) {
    for (const [k, d] of nextDue) if (d <= now) nextDue.delete(k);
    // Still full of people active within the hour: forget the tenth set longest ago (a Map keeps
    // insertion order), so it never grows without bound and never drops everyone at once.
    if (nextDue.size >= MAX_REMEMBERED) {
      let drop = Math.ceil(MAX_REMEMBERED / 10);
      for (const k of nextDue.keys()) {
        if (drop-- <= 0) break;
        nextDue.delete(k);
      }
    }
  }
  // Moved to the end, so the Map's order is the order entries were last set: oldest first.
  nextDue.delete(key);
  nextDue.set(key, due);
}

/**
 * Sets the member's last_active_at to now unless it's under an hour old, and returns what it is
 * after: the new time, the recent one it kept, or null if they aren't a member. Inside the
 * workspace, under RLS.
 */
export async function markActive(
  tenant: TenantDatabase,
  workspaceId: string,
  userId: string,
): Promise<Date | null> {
  return tenant.withWorkspace(workspaceId, async (tx) => {
    const member = and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId));
    // Most callers find it recent and write nothing; a second writer at the same moment waits for
    // the first, sees the new time, and writes nothing either.
    const [written] = await tx
      .update(memberships)
      .set({ lastActiveAt: sql`now()` })
      .where(
        and(
          member,
          or(
            isNull(memberships.lastActiveAt),
            lt(
              memberships.lastActiveAt,
              sql`now() - make_interval(secs => ${ACTIVE_EVERY_MS / 1000})`,
            ),
          ),
        ),
      )
      .returning({ at: memberships.lastActiveAt });
    if (written) return written.at;
    const [kept] = await tx
      .select({ at: memberships.lastActiveAt })
      .from(memberships)
      .where(member);
    return kept?.at ?? null;
  });
}

/**
 * Notes that a member used the workspace just now. Returns at once: when this process wrote or saw
 * a time under an hour old it does nothing, and otherwise markActive runs in the background, its
 * errors dropped. Never throws.
 */
export function noteActive(
  tenant: TenantDatabase,
  workspaceId: string,
  userId: string,
  now: number = Date.now(),
): void {
  const key = `${workspaceId}:${userId}`;
  if ((nextDue.get(key) ?? 0) > now) return;
  // Claimed before the write starts, so this process's other requests meanwhile skip it.
  remember(key, now + ACTIVE_EVERY_MS, now);
  const write = markActive(tenant, workspaceId, userId)
    .then(
      (at) => {
        // The stored time is the database's clock. If this one runs ahead of it, the time an hour
        // on may already have passed here: wait at least a minute, so a skewed clock can't make
        // every request ask again.
        if (at) remember(key, Math.max(at.getTime() + ACTIVE_EVERY_MS, now + RETRY_MS), now);
      },
      () => remember(key, now + RETRY_MS, now),
    )
    .finally(() => writing.delete(write));
  writing.add(write);
}

/** For tests: waits for every background write this process has started. */
export async function settleActivity(): Promise<void> {
  while (writing.size > 0) await Promise.all([...writing]);
}

/** For tests: forgets which members this process has written, as a new process would. */
export function forgetActivity(): void {
  nextDue.clear();
}

/** A member and when they last used the workspace (null: not since it was recorded). */
export interface MemberActivity {
  userId: string;
  lastActiveAt: Date | null;
}

/**
 * Every member of the workspace and when they last used it, to the hour, by user id.
 *
 * A stable contract: a host calls it as backcast_system, which sees every workspace, so it filters
 * by `workspaceId` itself; inside withMember (backcast_app, under RLS) it works the same. `tx` is
 * anything that can select: a transaction or a database. Keep its name, arguments and result as
 * they are; add to the result only in ways that don't break a caller.
 */
export async function lastActive(
  tx: Pick<ScopedTx, "select">,
  workspaceId: string,
): Promise<MemberActivity[]> {
  return tx
    .select({ userId: memberships.userId, lastActiveAt: memberships.lastActiveAt })
    .from(memberships)
    .where(eq(memberships.workspaceId, workspaceId))
    .orderBy(asc(memberships.userId));
}
