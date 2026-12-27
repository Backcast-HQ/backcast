// Sign-ins in the audit log (ADR 0061). A sign-in names an account, not a workspace, so it goes in
// the log of every workspace the account is a member of that keeps one. It's written just after the
// session is made or ended, not in its transaction, which is Better Auth's.
import { and, eq, sql } from "drizzle-orm";
import type { AuditGate } from "./audit-gate.ts";
import { auditSummary, writeAudit, type AuditActor, type AuditClient } from "./audit.ts";
import { workspacesForUser } from "./members.ts";
import { auditEvents } from "./schema/audit-events.ts";
import { memberships, users } from "./schema/tenancy.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

/**
 * Failed sign-ins kept per member in a workspace's log in any hour. The sign-in limits count
 * attempts per client, so someone with many clients gets more tries than one; this is what keeps
 * them from filling the log.
 */
export const FAILED_SIGN_INS_AN_HOUR = 20;

export type SignInAction = "auth.signed_in" | "auth.signed_out" | "auth.sign_in_failed";

export interface SignInAuditDeps {
  tenant: TenantDatabase;
  gate: AuditGate;
  /** Told of a workspace it couldn't be written for; the others still are. */
  onError: (error: unknown) => void;
}

/**
 * Records that an account signed in, signed out, or that a sign-in to it failed, in each of its
 * workspaces' logs that's on. Reads nothing with no host. Never rejects, and never call it before
 * answering a failed sign-in: only an address with an account gets this far, so waiting for it
 * would tell them apart.
 */
export async function recordSignIn(
  deps: SignInAuditDeps,
  action: SignInAction,
  userId: string,
  client: AuditClient,
): Promise<void> {
  if (!deps.gate.enabled) return;
  try {
    const mine = await workspacesForUser(deps.tenant, userId);
    const on = await Promise.all(mine.map((w) => deps.gate.on(w)));
    for (const { id } of mine.filter((_, i) => on[i])) {
      await deps.tenant
        .withWorkspace(id, (tx) => writeSignIn(tx, id, action, userId, client))
        .catch(deps.onError);
    }
  } catch (error) {
    deps.onError(error);
  }
}

async function writeSignIn(
  tx: ScopedTx,
  workspaceId: string,
  action: SignInAction,
  userId: string,
  client: AuditClient,
): Promise<void> {
  // Read here, so someone removed since is in no log they've left.
  const [person] = await tx
    .select({ name: users.name, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  if (!person) return;
  if (action !== "auth.sign_in_failed") {
    const actor: AuditActor = { kind: "user", userId, name: person.name, email: person.email };
    await writeAudit(tx, { workspaceId, actor }, action, auditSummary(action), [null], client);
    return;
  }
  // One at a time per member, so failures at once can't pass the limit together.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`backcast:audit:${workspaceId}:${userId}`}))`,
  );
  const e = auditEvents;
  const [recent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(e)
    .where(
      and(
        eq(e.targetType, "member"),
        eq(e.targetId, userId),
        eq(e.action, action),
        sql`${e.at} > clock_timestamp() - interval '1 hour'`,
      ),
    );
  const before = recent?.n ?? 0;
  if (before >= FAILED_SIGN_INS_AN_HOUR) return;
  const summary = auditSummary(action, before + 1 < FAILED_SIGN_INS_AN_HOUR ? "failed" : "last");
  // Whoever tried hasn't shown who they are: the member is what it was done to.
  const actor: AuditActor = { kind: "user", userId: null, name: null, email: null };
  const target = { type: "member", id: userId, label: person.name || person.email };
  await writeAudit(tx, { workspaceId, actor }, action, summary, [target], client);
}
