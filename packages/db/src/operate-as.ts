// Operate as (ADR 0030): a time-limited session as a member, which a plugin asks for on behalf of
// its staff. A session starts inside the workspace, as the app, after the member is checked; its
// link is opened, its cookie checked on each request, and it's ended and swept as backcast_system,
// which finds it by a token before any workspace is known (OperateAsStore).
//
// Each session has two secrets, and only their SHA-256 is stored: the link's token, which works
// once and for two minutes, and the cookie's token, made when the link is opened. Every time is
// the database's own now(), so web processes with drifting clocks agree on when a session ends.
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { operateAsSessions, type OperateAsEndReason } from "./schema/operate-as.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { auditAs, OPERATE_AS_TARGET, recordAudit, recordSessionAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/** The longest a session may last, and its default. The table refuses longer. */
export const OPERATE_AS_MAX_MINUTES = 30;
/** How long a session's link works. */
export const OPERATE_AS_LINK_SECONDS = 120;
export const OPERATE_AS_STAFF_NAME_MAX = 200;
export const OPERATE_AS_REASON_MAX = 500;

/** Who is helping: the plugin's word for its own staff member. */
export interface OperateAsStaff {
  name: string;
  email: string;
}

export interface OperateAsRequest {
  workspaceId: string;
  userId: string;
  staff: OperateAsStaff;
  reason: string;
  /** Allow changes (some are never allowed). Default false: read only. */
  write?: boolean;
  /** Whole minutes, 1 to 30. Default 30. */
  ttlMinutes?: number;
}

/** A request that failed its checks, or a member who isn't one. Its message is safe to show. */
export class OperateAsRefusedError extends Error {
  override readonly name = "OperateAsRefusedError";
}

/** What a session records, as the host hook is told it. */
export interface OperateAsRecord {
  sessionId: string;
  workspaceId: string;
  userId: string;
  staff: OperateAsStaff;
  reason: string;
  write: boolean;
  startedAt: Date;
  expiresAt: Date;
  endedAt: Date | null;
}

export interface StartedOperateAs extends OperateAsRecord {
  /** The workspace's address, to build the link on its host. */
  workspaceSlug: string;
  /** The one-use link's token. Never log it or store it: only its hash is kept. */
  linkToken: string;
  linkExpiresAt: Date;
}

/** Where a link was opened from, as the request reported it: kept for the record. */
export interface OperateAsClient {
  ip?: string | null;
  userAgent?: string | null;
}

/** A session that's open: what a request made with its cookie runs as. */
export interface ActiveOperateAs {
  sessionId: string;
  workspaceId: string;
  workspaceSlug: string;
  user: { id: string; email: string; name: string | null };
  staff: OperateAsStaff;
  write: boolean;
  expiresAt: Date;
}

/** A string cut to at most `max` characters, or null when there's none. */
function clip(value: string | null | undefined, max: number): string | null {
  const v = typeof value === "string" ? value.trim() : "";
  return v ? v.slice(0, max) : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** SHA-256 of a token, hex: what's stored and looked up. */
export function hashOperateAsToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A new token: 256 random bits, base64url. */
export function newOperateAsToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Whether a presented string could be a token at all, before any lookup. */
export function isOperateAsToken(token: string): boolean {
  return TOKEN.test(token);
}

/** Checks and trims a request, or throws OperateAsRefusedError saying what's wrong. */
export function checkOperateAsRequest(
  req: OperateAsRequest,
): Required<OperateAsRequest> & { staff: OperateAsStaff } {
  const refuse = (message: string): never => {
    throw new OperateAsRefusedError(message);
  };
  if (typeof req !== "object" || req === null) refuse("operateAs needs a request");
  if (typeof req.workspaceId !== "string" || !UUID.test(req.workspaceId)) {
    refuse("workspaceId must be a UUID");
  }
  if (typeof req.userId !== "string" || !UUID.test(req.userId)) refuse("userId must be a UUID");
  const name = typeof req.staff?.name === "string" ? req.staff.name.trim() : "";
  if (!name || name.length > OPERATE_AS_STAFF_NAME_MAX) {
    refuse(`staff.name must be 1 to ${OPERATE_AS_STAFF_NAME_MAX} characters`);
  }
  const email = typeof req.staff?.email === "string" ? req.staff.email.trim() : "";
  if (email.length > 320 || !EMAIL.test(email)) refuse("staff.email must be an email address");
  const reason = typeof req.reason === "string" ? req.reason.trim() : "";
  if (!reason || reason.length > OPERATE_AS_REASON_MAX) {
    refuse(`reason must be 1 to ${OPERATE_AS_REASON_MAX} characters`);
  }
  if (req.write !== undefined && typeof req.write !== "boolean") refuse("write must be a boolean");
  const ttl = req.ttlMinutes ?? OPERATE_AS_MAX_MINUTES;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > OPERATE_AS_MAX_MINUTES) {
    refuse(`ttlMinutes must be a whole number from 1 to ${OPERATE_AS_MAX_MINUTES}`);
  }
  return {
    workspaceId: req.workspaceId,
    userId: req.userId,
    staff: { name, email },
    reason,
    write: req.write === true,
    ttlMinutes: ttl,
  };
}

const NOT_A_MEMBER = "That person isn't a member of that workspace.";
const SCHEDULED_FOR_DELETION = "That workspace is scheduled for deletion.";

/**
 * Starts a session in the workspace `tx` is scoped to, for the plugin named `startedBy`. Refuses a
 * request that fails its checks and a user who isn't a member (or a workspace that doesn't exist)
 * with OperateAsRefusedError. Returns the link's token, which is stored only as its hash.
 */
export async function startOperateAs(
  tx: ScopedTx,
  startedBy: string,
  request: OperateAsRequest,
): Promise<StartedOperateAs> {
  const req = checkOperateAsRequest(request);
  const [member] = await tx
    .select({
      slug: workspaces.slug,
      deleteAfter: workspaces.deleteAfter,
      name: users.name,
      email: users.email,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, req.workspaceId), eq(memberships.userId, req.userId)));
  if (!member) throw new OperateAsRefusedError(NOT_A_MEMBER);
  // A workspace scheduled for deletion is locked (ADR 0039): no one starts a session in it.
  if (member.deleteAfter) throw new OperateAsRefusedError(SCHEDULED_FOR_DELETION);
  const linkToken = newOperateAsToken();
  const [row] = await tx
    .insert(operateAsSessions)
    .values({
      workspaceId: req.workspaceId,
      userId: req.userId,
      startedBy,
      staffName: req.staff.name,
      staffEmail: req.staff.email,
      reason: req.reason,
      write: req.write,
      linkTokenHash: hashOperateAsToken(linkToken),
      startedAt: sql`now()`,
      // Never past the session's own expiry, for a session shorter than its link.
      linkExpiresAt: sql`least(now() + make_interval(secs => ${OPERATE_AS_LINK_SECONDS}),
        now() + make_interval(mins => ${req.ttlMinutes}))`,
      expiresAt: sql`now() + make_interval(mins => ${req.ttlMinutes})`,
    })
    .returning();
  if (!row) throw new Error("starting a session returned no row");
  // The staff member's, viewing as this one: what the session goes on to change is too.
  auditAs(tx, {
    kind: "staff",
    staffEmail: req.staff.email,
    userId: req.userId,
    name: member.name,
    email: member.email,
  });
  const target = { type: OPERATE_AS_TARGET, id: row.id, label: req.staff.name };
  await recordAudit(tx, "operate_as.started", target, req.write ? "write" : "read");
  return {
    ...record(row),
    workspaceSlug: member.slug,
    linkToken,
    linkExpiresAt: row.linkExpiresAt,
  };
}

/** The sessions of the workspace `tx` is scoped to, newest first: its record. */
export async function listOperateAsSessions(tx: ScopedTx, limit = 100): Promise<OperateAsRecord[]> {
  const rows = await tx
    .select()
    .from(operateAsSessions)
    .orderBy(sql`${operateAsSessions.startedAt} desc`)
    .limit(limit);
  return rows.map(record);
}

type Row = typeof operateAsSessions.$inferSelect;

function record(row: Row): OperateAsRecord {
  return {
    sessionId: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    staff: { name: row.staffName, email: row.staffEmail },
    reason: row.reason,
    write: row.write,
    startedAt: row.startedAt,
    expiresAt: row.expiresAt,
    endedAt: row.endedAt,
  };
}

/** The operate_as_sessions table as backcast_system reaches it (SystemDatabase.operateAs). */
export interface OperateAsStore {
  /**
   * Opens a session's link, once: in one statement, only if the link hasn't been opened, hasn't
   * expired, the session hasn't ended and the user is still a member. Records the cookie's token
   * (as its hash). With `workspaceSlug`, only a session in that workspace opens. Null for anything
   * else, never saying which. Of two at once, one wins.
   */
  redeem(
    linkToken: string,
    sessionToken: string,
    workspaceSlug?: string,
    client?: OperateAsClient,
  ): Promise<ActiveOperateAs | null>;
  /** The open session a cookie's token names, or null when it's unknown, ended or expired. */
  active(sessionToken: string): Promise<ActiveOperateAs | null>;
  /**
   * Ends a session the cookie's token names, if it hasn't ended. Returns its record, or null. A
   * session already past its expiry is recorded as expired, at its expiry.
   */
  endByToken(sessionToken: string, reason: OperateAsEndReason): Promise<OperateAsRecord | null>;
  /**
   * Ends a session by id, if it hasn't ended and, with `startedBy`, that plugin started it.
   * Returns its record, or null. A session already past its expiry is recorded as expired, at its
   * expiry. The host still hears of the end, once, even for hook_failed: a start it took too long
   * to accept may have been accepted after all.
   */
  end(
    sessionId: string,
    reason: OperateAsEndReason,
    startedBy?: string,
  ): Promise<OperateAsRecord | null>;
  /**
   * Marks the host as told of a session's end, if it ended and wasn't marked yet. Returns the
   * record the first time only, so the host hears of each end at most once.
   */
  claimEndNotice(sessionId: string): Promise<OperateAsRecord | null>;
  /**
   * Ends sessions whose link went unused (at the link's expiry) or whose time ran out (at their
   * expiry), then claims up to `limit` ended sessions the host hasn't heard end. Returns those.
   */
  sweep(limit: number): Promise<OperateAsRecord[]>;
}

export function operateAsStore(db: NodePgDatabase): OperateAsStore {
  const s = operateAsSessions;
  const activeFields = {
    sessionId: s.id,
    workspaceId: s.workspaceId,
    workspaceSlug: workspaces.slug,
    userId: s.userId,
    email: users.email,
    name: users.name,
    staffName: s.staffName,
    staffEmail: s.staffEmail,
    write: s.write,
    expiresAt: s.expiresAt,
  };
  type ActiveRow = {
    sessionId: string;
    workspaceId: string;
    workspaceSlug: string;
    userId: string;
    email: string;
    name: string | null;
    staffName: string;
    staffEmail: string;
    write: boolean;
    expiresAt: Date;
  };
  const active = (r: ActiveRow): ActiveOperateAs => ({
    sessionId: r.sessionId,
    workspaceId: r.workspaceId,
    workspaceSlug: r.workspaceSlug,
    user: { id: r.userId, email: r.email, name: r.name || null },
    staff: { name: r.staffName, email: r.staffEmail },
    write: r.write,
    expiresAt: r.expiresAt,
  });
  const isMember = sql`exists (select 1 from ${memberships} m
    where m.workspace_id = ${s.workspaceId} and m.user_id = ${s.userId})`;
  const running = and(isNull(s.endedAt), sql`${s.expiresAt} > now()`);
  // Ending a session that ran out but wasn't swept yet records what happened: it expired, then.
  const ending = (reason: OperateAsEndReason) => ({
    endedAt: sql<Date>`least(now(), ${s.expiresAt})`,
    endReason:
      reason === "hook_failed"
        ? reason
        : sql<OperateAsEndReason>`case when ${s.expiresAt} <= now() then 'expired' else ${reason} end`,
  });

  /** Ends the session `where` finds, with its audit event, in one transaction. */
  async function endOne(
    where: SQL | undefined,
    reason: OperateAsEndReason,
  ): Promise<OperateAsRecord | null> {
    return db.transaction(async (tx) => {
      const [row] = await tx.update(s).set(ending(reason)).where(where).returning();
      if (!row) return null;
      const why = row.endReason ?? reason;
      await recordSessionAudit(tx, [row.id], "operate_as.ended", undefined, why);
      return record(row);
    });
  }

  /** Ends every running session `where` finds, as of the time in `at`, with their audit events. */
  async function endAll(
    reason: "link_unused" | "expired",
    at: typeof s.linkExpiresAt | typeof s.expiresAt,
    where: SQL | undefined,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      const rows = await tx
        .update(s)
        .set({ endedAt: sql`${at}`, endReason: reason })
        .where(and(isNull(s.endedAt), where))
        .returning({ id: s.id });
      const ids = rows.map((r) => r.id);
      await recordSessionAudit(tx, ids, "operate_as.ended", undefined, reason);
    });
  }

  async function findActive(sessionToken: string): Promise<ActiveOperateAs | null> {
    if (!isOperateAsToken(sessionToken)) return null;
    const [row] = await db
      .select(activeFields)
      .from(s)
      .innerJoin(workspaces, eq(workspaces.id, s.workspaceId))
      .innerJoin(users, eq(users.id, s.userId))
      .where(
        and(
          eq(s.sessionTokenHash, hashOperateAsToken(sessionToken)),
          isNotNull(s.redeemedAt),
          running,
        ),
      );
    return row ? active(row) : null;
  }

  return {
    async redeem(linkToken, sessionToken, workspaceSlug, client) {
      if (!isOperateAsToken(linkToken) || !isOperateAsToken(sessionToken)) return null;
      // One statement: the row lock makes a second redemption waiting on it re-check
      // redeemed_at once the first commits, and find nothing.
      const opened = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(s)
          .set({
            redeemedAt: sql`now()`,
            sessionTokenHash: hashOperateAsToken(sessionToken),
            redeemedIp: clip(client?.ip, 64),
            redeemedUserAgent: clip(client?.userAgent, 512),
          })
          .where(
            and(
              eq(s.linkTokenHash, hashOperateAsToken(linkToken)),
              isNull(s.redeemedAt),
              sql`${s.linkExpiresAt} > now()`,
              running,
              isMember,
              ...(workspaceSlug === undefined
                ? []
                : [
                    sql`exists (select 1 from ${workspaces} w
                    where w.id = ${s.workspaceId} and w.slug = ${workspaceSlug})`,
                  ]),
            ),
          )
          .returning({ id: s.id });
        if (!row) return false;
        const from = { ip: client?.ip ?? null, userAgent: client?.userAgent ?? null };
        await recordSessionAudit(tx, [row.id], "operate_as.opened", from);
        return true;
      });
      return opened ? findActive(sessionToken) : null;
    },
    active: findActive,
    async endByToken(sessionToken, reason) {
      if (!isOperateAsToken(sessionToken)) return null;
      return endOne(
        and(eq(s.sessionTokenHash, hashOperateAsToken(sessionToken)), isNull(s.endedAt)),
        reason,
      );
    },
    async end(sessionId, reason, startedBy) {
      if (!UUID.test(sessionId)) return null;
      return endOne(
        and(
          eq(s.id, sessionId),
          isNull(s.endedAt),
          ...(startedBy === undefined ? [] : [eq(s.startedBy, startedBy)]),
        ),
        reason,
      );
    },
    async claimEndNotice(sessionId) {
      if (!UUID.test(sessionId)) return null;
      const [row] = await db
        .update(s)
        .set({ endNotifiedAt: sql`now()` })
        .where(and(eq(s.id, sessionId), isNotNull(s.endedAt), isNull(s.endNotifiedAt)))
        .returning();
      return row ? record(row) : null;
    },
    async sweep(limit) {
      const unused = and(isNull(s.redeemedAt), sql`${s.linkExpiresAt} <= now()`);
      await endAll("link_unused", s.linkExpiresAt, unused);
      await endAll("expired", s.expiresAt, sql`${s.expiresAt} <= now()`);
      const due = db
        .select({ id: s.id })
        .from(s)
        .where(and(isNotNull(s.endedAt), isNull(s.endNotifiedAt)))
        .orderBy(s.endedAt)
        .limit(limit)
        .for("update", { skipLocked: true });
      const rows = await db
        .update(s)
        .set({ endNotifiedAt: sql`now()` })
        .where(and(sql`${s.id} in (${due})`, isNull(s.endNotifiedAt)))
        .returning();
      return rows.map(record);
    },
  };
}
