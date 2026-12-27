// Deleting a workspace (ADR 0039, migration 0075). An owner schedules it from settings, or a host
// calls deleteWorkspace; either way the workspace is locked until `delete_after`, any owner can
// cancel until then, and the worker's `workspace.purge` job then removes it:
//
// 1. shred: the tombstone is written and the workspace's data keys deleted (backcast_system), so no
//    sealed value can be opened again; then its sealed credentials go and every connection is
//    marked removed (backcast_app, in the workspace), so no sync writes to it again;
// 2. the warehouse, a connection at a time, by the connection purge;
// 3. finish: the workspace row, which cascades to everything left, the accounts of people left in
//    no workspace, and the workspace's jobs; the tombstone records when.
//
// Every step only deletes what is still there, so the job can stop anywhere and start again.
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { aiSettings } from "./schema/ai.ts";
import { connections, loginCredentials } from "./schema/connections.ts";
import { workspaceKeys } from "./schema/keys.ts";
import { platformApps } from "./schema/platform-apps.ts";
import { operateAsSessions } from "./schema/operate-as.ts";
import { memberships, users, workspaces } from "./schema/tenancy.ts";
import { workspaceDeletions } from "./schema/workspace-deletions.ts";
import { jobs, JOBS_SCHEMA } from "./jobs.ts";
import { recordAudit } from "./audit.ts";
import type { Database, ScopedTx } from "./tenant.ts";

/** How long a scheduled deletion waits, so any owner can cancel it. */
export const DELETION_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What can run statements: a transaction, or a database for a single statement. */
type Tx = Pick<ScopedTx, "select" | "insert" | "update" | "delete" | "execute">;

export type DeletionOrigin = "owner" | "host";

/** A deletion waiting for its time: the workspace is locked until `deleteAfter`. */
export interface ScheduledDeletion {
  requestedAt: Date;
  origin: DeletionOrigin;
  /** The owner who asked; null for a host, or once their account is gone. */
  requestedBy: string | null;
  deleteAfter: Date;
}

const scheduledColumns = {
  requestedAt: workspaces.deletionRequestedAt,
  origin: workspaces.deletionOrigin,
  requestedBy: workspaces.deletionRequestedBy,
  deleteAfter: workspaces.deleteAfter,
};

type ScheduledRow = {
  requestedAt: Date | null;
  origin: DeletionOrigin | null;
  requestedBy: string | null;
  deleteAfter: Date | null;
};

const asScheduled = (row: ScheduledRow | undefined): ScheduledDeletion | null =>
  row?.requestedAt && row.origin && row.deleteAfter
    ? {
        requestedAt: row.requestedAt,
        origin: row.origin,
        requestedBy: row.requestedBy,
        deleteAfter: row.deleteAfter,
      }
    : null;

/** The workspace's scheduled deletion, or null when none is (or it isn't there). */
export async function workspaceDeletion(
  tx: Pick<ScopedTx, "select">,
  workspaceId: string,
): Promise<ScheduledDeletion | null> {
  const [row] = await tx
    .select(scheduledColumns)
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return asScheduled(row);
}

/**
 * Schedules the workspace's deletion for an owner, `DELETION_WINDOW_DAYS` from now, by the
 * database's clock. Inside withMember: the caller has checked the person is an owner, confirmed
 * the slug and signed in recently. Already scheduled, it leaves the request as it was and returns
 * it.
 */
export async function scheduleWorkspaceDeletion(
  tx: Pick<ScopedTx, "select" | "update" | "execute">,
  workspaceId: string,
  userId: string,
): Promise<ScheduledDeletion> {
  const [row] = await tx
    .update(workspaces)
    .set({
      deletionRequestedAt: sql`now()`,
      deletionOrigin: "owner",
      deletionRequestedBy: userId,
      deleteAfter: sql`now() + make_interval(days => ${DELETION_WINDOW_DAYS})`,
      deletionAnnouncedAt: null,
      deletionStartedAt: null,
    })
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletionRequestedAt)))
    .returning(scheduledColumns);
  if (row) {
    const target = { type: "workspace", id: workspaceId, label: null };
    await recordAudit(tx, "workspace.deletion_scheduled", target);
  }
  const scheduled = asScheduled(row) ?? (await workspaceDeletion(tx, workspaceId));
  if (!scheduled) throw new Error("scheduleWorkspaceDeletion: the workspace isn't there");
  return scheduled;
}

/**
 * Cancels the workspace's scheduled deletion, while its time hasn't come. True when it canceled
 * one. Works for an owner inside withMember and for a host as backcast_system: once the purge may
 * start it refuses, and the purge locks the row before it starts, so the two never both win.
 */
export async function cancelWorkspaceDeletion(
  tx: Pick<ScopedTx, "update" | "execute">,
  workspaceId: string,
): Promise<boolean> {
  assertUuid(workspaceId);
  const done = await tx
    .update(workspaces)
    .set({
      deletionRequestedAt: null,
      deletionOrigin: null,
      deletionRequestedBy: null,
      deleteAfter: null,
      deletionAnnouncedAt: null,
    })
    .where(
      and(
        eq(workspaces.id, workspaceId),
        isNotNull(workspaces.deleteAfter),
        // The purge sets this under the row lock; a cancel blocked behind it re-reads the row and
        // sees it, so the two never both win. clock_timestamp: this statement's time, not the
        // transaction's.
        isNull(workspaces.deletionStartedAt),
        sql`${workspaces.deleteAfter} > clock_timestamp()`,
      ),
    )
    .returning({ id: workspaces.id });
  const targets = done.map((w) => ({ type: "workspace", id: w.id, label: null }));
  await recordAudit(tx, "workspace.deletion_canceled", targets);
  return done.length > 0;
}

export interface DeleteWorkspaceOptions {
  /** Purge at this time instead of `DELETION_WINDOW_DAYS` from now. */
  after?: Date;
  /**
   * Purge as soon as the worker next looks, and shred the workspace's data keys in this
   * transaction, so its stored credentials can't be opened from the moment it commits.
   */
  immediately?: boolean;
}

export type DeleteWorkspaceResult =
  | { status: "scheduled"; deleteAfter: Date }
  /** Already deleted: only its tombstone is left. */
  | { status: "gone" }
  /** No workspace by that id, and none was ever deleted. */
  | { status: "missing" };

/**
 * Deletes a workspace for a host (ADR 0039), with no signed-in session: for a host's own
 * processes, such as a closed account, never wired to a customer's request. Call it as
 * backcast_system, which sees every workspace; `tx` is a transaction or a database.
 *
 * By default it schedules the same `DELETION_WINDOW_DAYS` an owner gets: the workspace is locked,
 * its owners are emailed and may cancel, and the worker purges it when the time comes. Calling it
 * on a workspace already scheduled only ever moves the time earlier.
 *
 * A stable contract: keep its name, arguments and result as they are, and add to them only in
 * ways that don't break a caller.
 */
export async function deleteWorkspace(
  tx: Tx,
  workspaceId: string,
  options: DeleteWorkspaceOptions = {},
): Promise<DeleteWorkspaceResult> {
  assertUuid(workspaceId);
  if (options.after !== undefined && Number.isNaN(options.after.getTime())) {
    throw new Error("deleteWorkspace: `after` isn't a valid date");
  }
  const target = options.immediately
    ? sql`now()`
    : options.after
      ? sql`${options.after.toISOString()}::timestamptz`
      : sql`now() + make_interval(days => ${DELETION_WINDOW_DAYS})`;
  const [row] = await tx
    .update(workspaces)
    .set({
      deletionRequestedAt: sql`coalesce(${workspaces.deletionRequestedAt}, now())`,
      deletionOrigin: sql`coalesce(${workspaces.deletionOrigin}, 'host')`,
      deleteAfter: sql`least(coalesce(${workspaces.deleteAfter}, ${target}), ${target})`,
      // Moved earlier: the owners are told again, of the new date.
      deletionAnnouncedAt: sql`case when ${target} < ${workspaces.deleteAfter} then null
        else ${workspaces.deletionAnnouncedAt} end`,
    })
    .where(eq(workspaces.id, workspaceId))
    .returning({ ...scheduledColumns });
  const scheduled = asScheduled(row);
  if (!scheduled) {
    const [tomb] = await tx
      .select({ id: workspaceDeletions.workspaceId })
      .from(workspaceDeletions)
      .where(eq(workspaceDeletions.workspaceId, workspaceId));
    return { status: tomb ? "gone" : "missing" };
  }
  // A locked workspace has no sessions as a member (ADR 0039): running ones end, and the worker's
  // operate-as sweep tells the host that started each.
  await tx
    .update(operateAsSessions)
    .set({ endedAt: sql`now()`, endReason: "ended" })
    .where(and(eq(operateAsSessions.workspaceId, workspaceId), isNull(operateAsSessions.endedAt)));
  if (options.immediately) await shredKeys(tx, workspaceId, scheduled);
  return { status: "scheduled", deleteAfter: scheduled.deleteAfter };
}

/** Writes the tombstone, if it isn't there, and deletes the workspace's data keys. */
async function shredKeys(tx: Tx, workspaceId: string, scheduled: ScheduledDeletion) {
  await tx
    .insert(workspaceDeletions)
    .values({ workspaceId, origin: scheduled.origin, requestedAt: scheduled.requestedAt })
    .onConflictDoNothing();
  await tx
    .update(workspaces)
    .set({ deletionStartedAt: sql`coalesce(${workspaces.deletionStartedAt}, now())` })
    .where(eq(workspaces.id, workspaceId));
  await tx.delete(workspaceKeys).where(eq(workspaceKeys.workspaceId, workspaceId));
}

/**
 * The purge's in-workspace step, as backcast_app inside withWorkspace, after the keys are shred:
 * deletes the workspace's sealed values (login credentials, platform apps, the AI provider
 * settings) and marks every connection removed, so no sync writes to one again. Returns every
 * connection's id, removed before or now, for the warehouse step.
 */
export async function shredWorkspaceSecrets(tx: ScopedTx, workspaceId: string): Promise<string[]> {
  assertUuid(workspaceId);
  await tx.delete(loginCredentials).where(eq(loginCredentials.workspaceId, workspaceId));
  await tx.delete(platformApps).where(eq(platformApps.workspaceId, workspaceId));
  await tx.delete(aiSettings).where(eq(aiSettings.workspaceId, workspaceId));
  await tx
    .update(connections)
    .set({ removedAt: sql`now()`, enabled: false, inReports: false })
    .where(and(eq(connections.workspaceId, workspaceId), isNull(connections.removedAt)));
  const rows = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(eq(connections.workspaceId, workspaceId))
    .orderBy(asc(connections.id));
  return rows.map((r) => r.id);
}

/** A scheduled deletion the owners haven't been told of, with what the email says. */
export interface DeletionNotice {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  requestedAt: Date;
  origin: DeletionOrigin;
  deleteAfter: Date;
  /** The owner who asked, if one did and their account is still there. */
  requestedBy: { name: string | null; email: string } | null;
  owners: { name: string | null; email: string }[];
}

/** What's left to say once a workspace is gone: its name, to the owners it had. */
export interface PurgedWorkspace {
  workspaceName: string;
  owners: { name: string | null; email: string }[];
  /** Accounts deleted with it: people who belonged to no other workspace. */
  accountsDeleted: number;
}

/** The workspaces table and tombstone as backcast_system reaches them (SystemDatabase). */
export interface WorkspaceDeletionStore {
  /** Workspaces whose time has come, longest waiting first. */
  due(limit: number): Promise<{ workspaceId: string; deleteAfter: Date }[]>;
  /** Scheduled deletions the owners haven't been emailed about, oldest first. */
  unannounced(limit: number): Promise<DeletionNotice[]>;
  /**
   * Marks a deletion as announced, if it's still the request made at `requestedAt` and wasn't
   * marked yet. True the first time only, so owners hear of each request once.
   */
  markAnnounced(workspaceId: string, requestedAt: Date): Promise<boolean>;
  /**
   * Starts the purge, if the workspace's time has come: writes the tombstone and deletes its data
   * keys, in one transaction with the row locked, so a cancel can't slip in. False when it isn't
   * due (canceled, moved, or already gone).
   */
  start(workspaceId: string): Promise<boolean>;
  /**
   * The purge's last step, once its warehouse rows are gone: deletes the workspace (which cascades
   * to everything left), then the accounts of its members who now belong to no workspace, then
   * its jobs other than running ones and the purge's own, and records the tombstone's end. Returns
   * what the last email needs, or null when there's no started purge of that workspace.
   */
  finish(workspaceId: string): Promise<PurgedWorkspace | null>;
  /** `deleteWorkspace` in a transaction of its own, for a host's plugin. */
  schedule(workspaceId: string, options?: DeleteWorkspaceOptions): Promise<DeleteWorkspaceResult>;
  /** `cancelWorkspaceDeletion` in a transaction of its own, for a host's plugin. */
  cancel(workspaceId: string): Promise<boolean>;
}

export function workspaceDeletionStore(db: Database): WorkspaceDeletionStore {
  return {
    schedule(workspaceId, options) {
      return db.transaction((tx) => deleteWorkspace(tx, workspaceId, options));
    },
    cancel(workspaceId) {
      return cancelWorkspaceDeletion(db, workspaceId);
    },
    async due(limit) {
      const rows = await db
        .select({ workspaceId: workspaces.id, deleteAfter: workspaces.deleteAfter })
        .from(workspaces)
        .where(lte(workspaces.deleteAfter, sql`now()`))
        .orderBy(asc(workspaces.deleteAfter))
        .limit(limit);
      return rows.flatMap((r) =>
        r.deleteAfter ? [{ workspaceId: r.workspaceId, deleteAfter: r.deleteAfter }] : [],
      );
    },
    async unannounced(limit) {
      const rows = await db
        .select({
          workspaceId: workspaces.id,
          workspaceName: workspaces.name,
          workspaceSlug: workspaces.slug,
          ...scheduledColumns,
        })
        .from(workspaces)
        .where(
          and(
            isNotNull(workspaces.deletionRequestedAt),
            isNull(workspaces.deletionAnnouncedAt),
            // One deleted at once has nothing to warn of: its owners hear when it's done.
            isNull(workspaces.deletionStartedAt),
          ),
        )
        .orderBy(asc(workspaces.deletionRequestedAt))
        .limit(limit);
      const notices: DeletionNotice[] = [];
      for (const row of rows) {
        const scheduled = asScheduled(row);
        if (!scheduled) continue;
        const owners = await ownersOf(db, row.workspaceId);
        const [asker] = scheduled.requestedBy
          ? await db
              .select({ name: users.name, email: users.email })
              .from(users)
              .where(eq(users.id, scheduled.requestedBy))
          : [];
        notices.push({
          workspaceId: row.workspaceId,
          workspaceName: row.workspaceName,
          workspaceSlug: row.workspaceSlug,
          requestedAt: scheduled.requestedAt,
          origin: scheduled.origin,
          deleteAfter: scheduled.deleteAfter,
          requestedBy: asker ?? null,
          owners,
        });
      }
      return notices;
    },
    async markAnnounced(workspaceId, requestedAt) {
      const done = await db
        .update(workspaces)
        .set({ deletionAnnouncedAt: sql`now()` })
        .where(
          and(
            eq(workspaces.id, workspaceId),
            // Postgres keeps microseconds; a Date read back keeps milliseconds.
            sql`date_trunc('milliseconds', ${workspaces.deletionRequestedAt}) = ${requestedAt.toISOString()}::timestamptz`,
            isNull(workspaces.deletionAnnouncedAt),
          ),
        )
        .returning({ id: workspaces.id });
      return done.length > 0;
    },
    async start(workspaceId) {
      assertUuid(workspaceId);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select(scheduledColumns)
          .from(workspaces)
          .where(and(eq(workspaces.id, workspaceId), lte(workspaces.deleteAfter, sql`now()`)))
          .for("update");
        const scheduled = asScheduled(row);
        if (!scheduled) return false;
        await shredKeys(tx, workspaceId, scheduled);
        return true;
      });
    },
    async finish(workspaceId) {
      assertUuid(workspaceId);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select({ name: workspaces.name })
          .from(workspaces)
          .innerJoin(workspaceDeletions, eq(workspaceDeletions.workspaceId, workspaces.id))
          .where(and(eq(workspaces.id, workspaceId), lte(workspaces.deleteAfter, sql`now()`)))
          .for("update", { of: workspaces });
        if (!row) return null;
        const owners = await ownersOf(tx, workspaceId);
        const members = (
          await tx
            .select({ userId: memberships.userId })
            .from(memberships)
            .where(eq(memberships.workspaceId, workspaceId))
        ).map((m) => m.userId);
        // Locked first, so someone joining another workspace meanwhile (whose new membership
        // checks their user row) waits for this, and their account then isn't deleted under them.
        if (members.length > 0) {
          await tx
            .select({ id: users.id })
            .from(users)
            .where(inArray(users.id, members))
            .orderBy(asc(users.id))
            .for("update");
        }
        await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));
        // People left in no workspace: their sign-in sessions and linked accounts cascade.
        const deleted =
          members.length === 0
            ? []
            : await tx
                .delete(users)
                .where(
                  and(
                    inArray(users.id, members),
                    sql`not exists (select 1 from ${memberships} m where m.user_id = ${users.id})`,
                  ),
                )
                .returning({ id: users.id });
        // Payloads hold ids only (jobs.ts), but a queued sync or alert for a workspace that's gone
        // has nothing left to do. Running jobs are left to end; the purge's own is still running.
        await tx.execute(sql`
          delete from ${sql.identifier(JOBS_SCHEMA)}.job
          where data->>'workspaceId' = ${workspaceId}
            and name <> ${jobs.workspacePurge.name}
            and state <> 'active'
        `);
        await tx
          .update(workspaceDeletions)
          .set({ purgedAt: sql`now()` })
          .where(eq(workspaceDeletions.workspaceId, workspaceId));
        return { workspaceName: row.name, owners, accountsDeleted: deleted.length };
      });
    },
  };
}

async function ownersOf(
  tx: Pick<ScopedTx, "select">,
  workspaceId: string,
): Promise<{ name: string | null; email: string }[]> {
  return tx
    .select({ name: users.name, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, "owner")))
    .orderBy(asc(users.email));
}

function assertUuid(value: string): void {
  if (!UUID.test(value)) throw new Error("workspaceId must be a UUID");
}

/** For tests and the sweep's log: when a deletion counts as overdue. */
export function overdue(deleteAfter: Date, now: Date = new Date()): boolean {
  return now.getTime() - deleteAfter.getTime() > DAY_MS;
}

/**
 * What a plugin's `CoreServices.workspaces` does (packages/plugin-api): the host's deleteWorkspace
 * and cancelWorkspaceDeletion, each in a transaction of its own as backcast_system. `system` is
 * asked for on each call, so a missing DATABASE_SYSTEM_URL rejects the call, not the start.
 */
export function workspaceDeletionServices(
  system: () => { workspaceDeletions: WorkspaceDeletionStore } | undefined,
): {
  deleteWorkspace(
    workspaceId: string,
    options?: DeleteWorkspaceOptions,
  ): Promise<DeleteWorkspaceResult>;
  cancelWorkspaceDeletion(workspaceId: string): Promise<boolean>;
} {
  const store = () => {
    const found = system()?.workspaceDeletions;
    if (!found) throw new Error("deleting a workspace needs DATABASE_SYSTEM_URL");
    return found;
  };
  return {
    deleteWorkspace: async (workspaceId, options) => store().schedule(workspaceId, options),
    cancelWorkspaceDeletion: async (workspaceId) => store().cancel(workspaceId),
  };
}
