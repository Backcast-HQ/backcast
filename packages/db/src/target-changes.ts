// A target's change log (ADR 0042, migration 0084), through the RLS-scoped transaction: what it
// reads, changed by a member or by Backcast itself. Backcast's entries name no member.
import { TargetChangeDetail, type SourceMigrationSummary } from "@backcast/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { targetChanges, targets } from "./schema/goals.ts";
import { sourceMigrations } from "./schema/source-migrations.ts";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

/** Who made a change: a member, by user id, or Backcast (`null`). */
export type ChangedBy = string | null;

export interface TargetChangeRecord {
  id: string;
  targetId: string;
  detail: TargetChangeDetail;
  /** The member's name or email; null for Backcast or a member who has left. */
  changedBy: string | null;
  byBackcast: boolean;
  changedAt: Date;
}

/** Adds an entry to a target's change log, in the caller's workspace. */
export async function recordTargetChange(
  tx: ScopedTx,
  change: { targetId: string; detail: TargetChangeDetail; by: ChangedBy },
): Promise<void> {
  const detail = TargetChangeDetail.parse(change.detail);
  await tx.insert(targetChanges).values({
    workspaceId: sql`app_workspace_id()`,
    id: randomUUID(),
    targetId: change.targetId,
    action: detail.action,
    detail,
    changedBy: change.by,
    byBackcast: change.by === null,
    // The clock, not the transaction's start, so two entries one change writes keep their order.
    changedAt: sql`clock_timestamp()`,
  });
}

/** The change logs of the brand's targets (or of those given), oldest first, by target. */
export async function listTargetChanges(
  tx: ScopedTx,
  brandId: string,
  targetIds?: readonly string[],
): Promise<Map<string, TargetChangeRecord[]>> {
  if (targetIds && targetIds.length === 0) return new Map();
  const rows = await tx
    .select({
      id: targetChanges.id,
      targetId: targetChanges.targetId,
      detail: targetChanges.detail,
      changedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
      byBackcast: targetChanges.byBackcast,
      changedAt: targetChanges.changedAt,
    })
    .from(targetChanges)
    .innerJoin(
      targets,
      and(
        eq(targets.workspaceId, targetChanges.workspaceId),
        eq(targets.id, targetChanges.targetId),
      ),
    )
    .leftJoin(users, eq(users.id, targetChanges.changedBy))
    .where(
      and(
        eq(targets.brandId, brandId),
        targetIds ? inArray(targetChanges.targetId, [...targetIds]) : undefined,
      ),
    )
    .orderBy(asc(targetChanges.changedAt), asc(targetChanges.id));
  const out = new Map<string, TargetChangeRecord[]>();
  for (const row of rows) {
    const record = { ...row, detail: TargetChangeDetail.parse(row.detail) };
    out.set(row.targetId, [...(out.get(row.targetId) ?? []), record]);
  }
  return out;
}

/** When the move to sources finished for the brand, with what it did; null before it has. */
export async function sourceMigrationOf(
  tx: ScopedTx,
  brandId: string,
): Promise<{ migratedAt: Date; summary: unknown } | null> {
  const [row] = await tx
    .select({ migratedAt: sourceMigrations.migratedAt, summary: sourceMigrations.summary })
    .from(sourceMigrations)
    .where(eq(sourceMigrations.brandId, brandId));
  return row ?? null;
}

/** The first key of the brand migration's transaction lock: "tipp" in hex, then 4. */
const SOURCE_MIGRATION_LOCK = 0x7469_7004;

/**
 * Takes the brand's migration lock for the rest of the transaction, without waiting: false when
 * another process is migrating the brand now, so two web processes starting at once never both do.
 */
export async function tryLockSourceMigration(tx: ScopedTx, brandId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(${SOURCE_MIGRATION_LOCK}, hashtext(${brandId})) as locked`,
  );
  return rows[0]?.locked === true;
}

/**
 * Records that the move to sources finished for the brand. False, and nothing written, when it
 * already had: a second run in the same transaction as the first's changes changes nothing.
 */
export async function recordSourceMigration(
  tx: ScopedTx,
  brandId: string,
  summary: SourceMigrationSummary,
): Promise<boolean> {
  const done = await tx
    .insert(sourceMigrations)
    .values({ workspaceId: sql`app_workspace_id()`, brandId, summary })
    .onConflictDoNothing()
    .returning({ brandId: sourceMigrations.brandId });
  return done.length > 0;
}
