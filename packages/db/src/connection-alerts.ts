// Connection alerts (migration 0030): an episode opens when a check finds a connection down and
// closes when one finds it healthy again, or paused. Each episode's "down" and "recovered" emails
// are marked queued here, and each person's email recorded as it's sent, so it goes once however
// often the check runs or the job is retried. Run inside withWorkspace;
// RLS keeps every query to the workspace.
import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  connectionAlertEmails,
  connectionAlerts,
  type ConnectionDownReason,
} from "./schema/connection-alerts.ts";
import { connectionLogins, connections, logins, syncState } from "./schema/connections.ts";
import { brands, memberships, users, workspaces } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

/**
 * A stream counts as failing after this many failed syncs in a row, so one platform hiccup that
 * the next sync clears doesn't send a "down" email and a "recovered" one an hour later.
 */
export const FAILING_AFTER = 2;

/** What the check needs to know about a connection. */
export interface ConnectionHealthInput {
  enabled: boolean;
  /** Logins linked to it, and how many of those still work. */
  logins: { linked: number; ok: number };
  streams: readonly { status: string; consecutiveFailures: number }[];
}

/**
 * Whether a connection is down now, and why; null when it isn't, or isn't watched: paused, or
 * with no login at all (never connected, like the demo's, so nothing went down). Needing a
 * sign-in comes first: nothing syncs until someone does (ADR 0010). Waiting out a platform quota
 * isn't down: nothing is broken, and it resumes by itself.
 */
export function connectionDown(c: ConnectionHealthInput): ConnectionDownReason | null {
  if (!c.enabled || c.logins.linked === 0) return null;
  if (c.logins.ok === 0 || c.streams.some((s) => s.status === "reauth_required")) return "reauth";
  if (c.streams.some((s) => s.status === "failing" && s.consecutiveFailures >= FAILING_AFTER)) {
    return "failing";
  }
  return null;
}

/** The connection's health as the check reads it, or null when it's gone. */
async function connectionHealth(
  tx: ScopedTx,
  connectionId: string,
): Promise<ConnectionHealthInput | null> {
  const [row] = await tx
    .select({ enabled: connections.enabled })
    .from(connections)
    .where(eq(connections.id, connectionId));
  if (!row) return null;
  const streams = await tx
    .select({ status: syncState.status, consecutiveFailures: syncState.consecutiveFailures })
    .from(syncState)
    .where(eq(syncState.connectionId, connectionId));
  const [linked] = await tx
    .select({
      linked: count(),
      ok: sql<number>`count(*) filter (where ${logins.status} = 'ok')`.mapWith(Number),
    })
    .from(connectionLogins)
    .innerJoin(
      logins,
      and(
        eq(logins.workspaceId, connectionLogins.workspaceId),
        eq(logins.id, connectionLogins.loginId),
      ),
    )
    .where(eq(connectionLogins.connectionId, connectionId));
  return {
    enabled: row.enabled,
    logins: { linked: linked?.linked ?? 0, ok: linked?.ok ?? 0 },
    streams,
  };
}

export type ConnectionAlertKind = "down" | "recovered";

/** An email the check found due: one kind, for one episode. */
export interface DueConnectionAlert {
  alertId: string;
  kind: ConnectionAlertKind;
}

/**
 * Compares the connection's health with its open episode, opens or closes one, and returns the
 * emails due: "down" for an open episode whose emails haven't been queued, "recovered" for a
 * recovered one whose "down" went out and whose "recovered" hasn't. Safe to run as often as
 * wanted; nothing is sent here, and a due email stays due until `markConnectionAlertSent`.
 */
export async function checkConnectionAlert(
  tx: ScopedTx,
  workspaceId: string,
  connectionId: string,
  now: Date = new Date(),
): Promise<DueConnectionAlert[]> {
  // The connection's row lock serializes two checks of one connection (a sync's and the sweep's).
  const [locked] = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(eq(connections.id, connectionId))
    .for("update");
  if (!locked) return [];
  const health = await connectionHealth(tx, connectionId);
  if (!health) return [];
  const reason = connectionDown(health);
  const [open] = await tx
    .select()
    .from(connectionAlerts)
    .where(and(eq(connectionAlerts.connectionId, connectionId), isNull(connectionAlerts.closedAt)));

  if (reason && !open) {
    const id = randomUUID();
    await tx
      .insert(connectionAlerts)
      .values({ workspaceId, id, connectionId, reason, openedAt: now, checkedAt: now });
    return [{ alertId: id, kind: "down" }];
  }
  if (reason && open) {
    await tx
      .update(connectionAlerts)
      .set({ reason, checkedAt: now })
      .where(eq(connectionAlerts.id, open.id));
    return open.downSentAt ? [] : [{ alertId: open.id, kind: "down" }];
  }
  if (open) {
    // Only a connection that can sync again has recovered. Paused, or left with no login at all,
    // it's no longer watched, and nothing true can be said about it: no email.
    const healed = health.enabled && health.logins.linked > 0;
    await tx
      .update(connectionAlerts)
      .set({ closedAt: now, closedAs: healed ? "recovered" : "stopped", checkedAt: now })
      .where(eq(connectionAlerts.id, open.id));
  }
  // A recovery whose emails are still due, this one's or an earlier one's whose queueing was lost.
  const due = await tx
    .select({ id: connectionAlerts.id })
    .from(connectionAlerts)
    .where(
      and(
        eq(connectionAlerts.connectionId, connectionId),
        eq(connectionAlerts.closedAs, "recovered"),
        isNotNull(connectionAlerts.downSentAt),
        isNull(connectionAlerts.recoveredSentAt),
      ),
    );
  return due.map((d) => ({ alertId: d.id, kind: "recovered" as const }));
}

/** Someone a connection alert goes to: an owner or admin who hasn't turned them off. */
export interface AlertRecipient {
  userId: string;
  email: string;
}

const recipientsWhere = and(
  inArray(memberships.role, ["owner", "admin"]),
  eq(memberships.connectionAlerts, true),
);

/** Who connection alerts go to now: owners and admins who haven't turned them off. */
export async function alertRecipients(tx: ScopedTx): Promise<AlertRecipient[]> {
  return tx
    .select({ userId: memberships.userId, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(recipientsWhere)
    .orderBy(users.email);
}

/**
 * Marks a due email's jobs queued (or, without email, its alert logged). Returns false when it was
 * already marked, or isn't due any more. The caller queues the jobs first and marks after, so a
 * crash in between only queues them again on the next check; `recordAlertEmail` keeps each person
 * to one email however often their job is queued.
 */
export async function markConnectionAlertSent(
  tx: ScopedTx,
  due: DueConnectionAlert,
  now: Date = new Date(),
): Promise<boolean> {
  const marked =
    due.kind === "down"
      ? await tx
          .update(connectionAlerts)
          .set({ downSentAt: now })
          .where(
            and(
              eq(connectionAlerts.id, due.alertId),
              isNull(connectionAlerts.closedAt),
              isNull(connectionAlerts.downSentAt),
            ),
          )
          .returning({ id: connectionAlerts.id })
      : await tx
          .update(connectionAlerts)
          .set({ recoveredSentAt: now })
          .where(
            and(
              eq(connectionAlerts.id, due.alertId),
              eq(connectionAlerts.closedAs, "recovered"),
              isNotNull(connectionAlerts.downSentAt),
              isNull(connectionAlerts.recoveredSentAt),
            ),
          )
          .returning({ id: connectionAlerts.id });
  return marked.length > 0;
}

/**
 * Records that one person is being sent one email of an episode. False when they already were:
 * send nothing. Run it in the transaction that sends, so a failed send rolls it back for the retry
 * and a second job for the same email waits on the first, then sees it sent.
 */
export async function recordAlertEmail(
  tx: ScopedTx,
  email: { workspaceId: string; alertId: string; kind: ConnectionAlertKind; userId: string },
): Promise<boolean> {
  const rows = await tx
    .insert(connectionAlertEmails)
    .values(email)
    .onConflictDoNothing()
    .returning({ userId: connectionAlertEmails.userId });
  return rows.length > 0;
}

/** What one alert email says, read when it's sent. Names are platform and people data. */
export interface ConnectionAlertDetails {
  alertId: string;
  reason: ConnectionDownReason;
  openedAt: Date;
  closedAt: Date | null;
  /** When its "down" emails were queued; null if they never were. */
  downSentAt: Date | null;
  connectionId: string;
  provider: string;
  connectionName: string;
  brandId: string;
  brandName: string;
  workspaceName: string;
  workspaceSlug: string;
}

/** The alert and what its email names, or null when it is gone or its connection was removed. */
export async function connectionAlertDetails(
  tx: ScopedTx,
  alertId: string,
): Promise<ConnectionAlertDetails | null> {
  const [row] = await tx
    .select({
      alertId: connectionAlerts.id,
      reason: connectionAlerts.reason,
      openedAt: connectionAlerts.openedAt,
      closedAt: connectionAlerts.closedAt,
      downSentAt: connectionAlerts.downSentAt,
      connectionId: connections.id,
      provider: connections.provider,
      connectionName: connections.name,
      brandId: brands.id,
      brandName: brands.name,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
    })
    .from(connectionAlerts)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionAlerts.workspaceId),
        eq(connections.id, connectionAlerts.connectionId),
      ),
    )
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, connections.workspaceId), eq(brands.id, connections.brandId)),
    )
    .innerJoin(workspaces, eq(workspaces.id, connectionAlerts.workspaceId))
    .where(and(eq(connectionAlerts.id, alertId), isNull(connections.removedAt)));
  return row ?? null;
}

/**
 * The recipient's address if they still get connection alerts (an owner or admin who hasn't
 * turned them off), checked again when each email is sent; null otherwise.
 */
export async function alertRecipient(tx: ScopedTx, userId: string): Promise<string | null> {
  const [row] = await tx
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.userId, userId), recipientsWhere));
  return row?.email ?? null;
}

/** Whether the member gets connection alert emails, or null when they aren't a member. */
export async function connectionAlertsOn(tx: ScopedTx, userId: string): Promise<boolean | null> {
  const [row] = await tx
    .select({ on: memberships.connectionAlerts })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  return row?.on ?? null;
}

/** Turns the member's own connection alert emails on or off. Returns whether they're a member. */
export async function setConnectionAlerts(
  tx: ScopedTx,
  userId: string,
  on: boolean,
): Promise<boolean> {
  const rows = await tx
    .update(memberships)
    .set({ connectionAlerts: on })
    .where(eq(memberships.userId, userId))
    .returning({ userId: memberships.userId });
  return rows.length > 0;
}
