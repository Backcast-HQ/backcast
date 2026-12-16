// The fields a team picked on a brand's connections (ADR 0044, Decision 3). Each pick is a row of
// connection_field_picks, and the connection's config `picks` lists the ones that land, which its
// connector reads. Every change here keeps the two in step, in one transaction.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { PICKS_CONFIG_KEY, type FieldPickFields, type PickStatus } from "@backcast/core";
import { setConnectionConfig, type ResetStreams } from "./brand-connections.ts";
import { connections } from "./schema/connections.ts";
import { connectionFieldPicks, pickedDaily } from "./schema/field-picks.ts";
import type { ScopedTx } from "./tenant.ts";

export type FieldPick = typeof connectionFieldPicks.$inferSelect;

export interface NewFieldPick {
  connectionId: string;
  /** The connector SDK's pickKey of the fields' ids. */
  pickKey: string;
  /** Checked against FieldPickFields from @backcast/core by the caller. */
  fields: FieldPickFields;
  overlaps?: readonly string[];
  /**
   * A dimension pick's family metrics (PickFamilyMetrics from @backcast/core, checked by the
   * caller): from the connector SDK's `familyMetricKeys` of its family. None for a metric pick.
   */
  familyMetrics?: Readonly<Record<string, string>>;
  /** Null: every sync. */
  cadenceHours?: number | null;
  /** The member picking it. */
  pickedBy: string | null;
}

/** The picks on a brand's connections, removed connections left out, oldest first. */
export async function listFieldPicks(tx: ScopedTx, brandId: string): Promise<FieldPick[]> {
  const rows = await tx
    .select({ pick: connectionFieldPicks })
    .from(connectionFieldPicks)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionFieldPicks.workspaceId),
        eq(connections.id, connectionFieldPicks.connectionId),
      ),
    )
    .where(and(eq(connections.brandId, brandId), isNull(connections.removedAt)))
    .orderBy(asc(connectionFieldPicks.pickedAt), asc(connectionFieldPicks.pickKey));
  return rows.map((r) => r.pick);
}

/** The brand's live connection, locked so its picks and config change together; null if none. */
async function lockConnection(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
): Promise<{ workspaceId: string } | null> {
  const [row] = await tx
    .select({ workspaceId: connections.workspaceId })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.id, connectionId),
        isNull(connections.removedAt),
      ),
    )
    .for("update");
  return row ?? null;
}

/** A pick as the connector reads it from config: its fields without Backcast's keys. */
function configPick(pick: FieldPick): Record<string, unknown> {
  return {
    key: pick.pickKey,
    fields: pick.fields.map(({ key: _key, ...field }) => field),
    ...(pick.cadenceHours === null ? {} : { cadenceHours: pick.cadenceHours }),
    ...(pick.overlapMetrics.length === 0 ? {} : { overlaps: pick.overlapMetrics }),
  };
}

/** Writes the connection's config `picks` from its rows: every pick that lands (all but paused). */
async function syncConfigPicks(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  opts: { resetStreams?: ResetStreams },
): Promise<void> {
  const picks = await tx
    .select()
    .from(connectionFieldPicks)
    .where(eq(connectionFieldPicks.connectionId, connectionId))
    .orderBy(asc(connectionFieldPicks.pickKey));
  await setConnectionConfig(
    tx,
    brandId,
    connectionId,
    { [PICKS_CONFIG_KEY]: picks.filter((p) => p.status !== "paused").map(configPick) },
    opts,
  );
}

/**
 * Saves a pick on the brand's connection, or updates one already there (its fields as the
 * platform now gives them, its overlaps and cadence; a paused pick resumes, backfilling). The
 * caller has run the connector's `check` and the person may pick. Returns false when the
 * connection isn't the brand's or was removed.
 */
export async function saveFieldPick(
  tx: ScopedTx,
  brandId: string,
  pick: NewFieldPick,
  opts: { resetStreams?: ResetStreams } = {},
): Promise<boolean> {
  const connection = await lockConnection(tx, brandId, pick.connectionId);
  if (!connection) return false;
  const values = {
    fields: pick.fields,
    key: pick.fields.length === 1 ? (pick.fields[0]?.key ?? null) : null,
    overlapMetrics: [...(pick.overlaps ?? [])],
    familyMetrics: { ...pick.familyMetrics },
    cadenceHours: pick.cadenceHours ?? null,
  };
  await tx
    .insert(connectionFieldPicks)
    .values({
      workspaceId: connection.workspaceId,
      connectionId: pick.connectionId,
      pickKey: pick.pickKey,
      pickedBy: pick.pickedBy,
      ...values,
    })
    .onConflictDoUpdate({
      target: [
        connectionFieldPicks.workspaceId,
        connectionFieldPicks.connectionId,
        connectionFieldPicks.pickKey,
      ],
      // The row as offered.
      set: {
        fields: sql`excluded.fields`,
        key: sql`excluded.key`,
        overlapMetrics: sql`excluded.overlap_metrics`,
        familyMetrics: sql`excluded.family_metrics`,
        cadenceHours: sql`excluded.cadence_hours`,
        status: sql`case when ${connectionFieldPicks.status} = 'paused' then 'backfilling' else ${connectionFieldPicks.status} end`,
        updatedAt: new Date(),
      },
    });
  await syncConfigPicks(tx, brandId, pick.connectionId, opts);
  return true;
}

/**
 * Pauses a pick (it stops landing and keeps its rows) or resumes it (backfilling what it missed).
 * Returns false when there's no such pick on the brand's live connection.
 */
export async function setFieldPickPaused(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  pickKey: string,
  paused: boolean,
  opts: { resetStreams?: ResetStreams } = {},
): Promise<boolean> {
  if (!(await lockConnection(tx, brandId, connectionId))) return false;
  const changed = await tx
    .update(connectionFieldPicks)
    .set({
      status: paused
        ? "paused"
        : sql`case when ${connectionFieldPicks.missingSince} is null then 'backfilling' else 'missing' end`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(connectionFieldPicks.connectionId, connectionId),
        eq(connectionFieldPicks.pickKey, pickKey),
      ),
    )
    .returning({ pickKey: connectionFieldPicks.pickKey });
  if (changed.length === 0) return false;
  await syncConfigPicks(tx, brandId, connectionId, opts);
  return true;
}

/**
 * Removes a pick and deletes its landed rows from `wh` (raw keeps them for replay). The caller
 * checks nothing reads it (Decision 10). Returns false when there's no such pick.
 */
export async function removeFieldPick(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  pickKey: string,
  opts: { resetStreams?: ResetStreams } = {},
): Promise<boolean> {
  if (!(await lockConnection(tx, brandId, connectionId))) return false;
  const removed = await tx
    .delete(connectionFieldPicks)
    .where(
      and(
        eq(connectionFieldPicks.connectionId, connectionId),
        eq(connectionFieldPicks.pickKey, pickKey),
      ),
    )
    .returning({ pickKey: connectionFieldPicks.pickKey });
  if (removed.length === 0) return false;
  await tx
    .delete(pickedDaily)
    .where(and(eq(pickedDaily.connectionId, connectionId), eq(pickedDaily.pickKey, pickKey)));
  await syncConfigPicks(tx, brandId, connectionId, opts);
  return true;
}

/**
 * Records a catalog read of a connection (Decision 10): picks whose fields the platform still has
 * are seen (and a missing one comes back, backfilling what the restatement window can), the rest
 * are missing from `at` on. A paused pick stays paused. Config is unchanged: a missing pick stays
 * in it, and the picked read skips it until it's back.
 */
export async function recordPickCatalog(
  tx: ScopedTx,
  connectionId: string,
  read: {
    seen: readonly string[];
    missing: readonly string[];
    at: Date;
    /** Dimension picks' family metrics as the connector now gives them, by pick key. */
    familyMetrics?: ReadonlyMap<string, Readonly<Record<string, string>>>;
  },
): Promise<void> {
  for (const [pickKey, familyMetrics] of read.familyMetrics ?? []) {
    await tx
      .update(connectionFieldPicks)
      .set({ familyMetrics: { ...familyMetrics } })
      .where(
        and(
          eq(connectionFieldPicks.connectionId, connectionId),
          eq(connectionFieldPicks.pickKey, pickKey),
        ),
      );
  }
  if (read.seen.length > 0) {
    await tx
      .update(connectionFieldPicks)
      .set({
        lastSeenAt: read.at,
        missingSince: null,
        status: sql`case when ${connectionFieldPicks.status} = 'missing' then 'backfilling' else ${connectionFieldPicks.status} end`,
        updatedAt: read.at,
      })
      .where(
        and(
          eq(connectionFieldPicks.connectionId, connectionId),
          inArray(connectionFieldPicks.pickKey, [...read.seen]),
        ),
      );
  }
  if (read.missing.length > 0) {
    await tx
      .update(connectionFieldPicks)
      .set({
        status: "missing",
        missingSince: sql`coalesce(${connectionFieldPicks.missingSince}, ${read.at})`,
        updatedAt: read.at,
      })
      .where(
        and(
          eq(connectionFieldPicks.connectionId, connectionId),
          inArray(connectionFieldPicks.pickKey, [...read.missing]),
          sql`${connectionFieldPicks.status} <> 'paused'`,
        ),
      );
  }
}

/** A connection's picks as the daily catalog read checks them, paused ones included. */
export async function connectionPicks(
  tx: ScopedTx,
  connectionId: string,
): Promise<Pick<FieldPick, "pickKey" | "fields" | "lastSeenAt">[]> {
  return tx
    .select({
      pickKey: connectionFieldPicks.pickKey,
      fields: connectionFieldPicks.fields,
      lastSeenAt: connectionFieldPicks.lastSeenAt,
    })
    .from(connectionFieldPicks)
    .where(eq(connectionFieldPicks.connectionId, connectionId))
    .orderBy(asc(connectionFieldPicks.pickKey));
}

/** Marks backfilling picks live once their history has landed (the picked sync's own state says). */
export async function markFieldPicksLive(
  tx: ScopedTx,
  connectionId: string,
  pickKeys: readonly string[],
): Promise<void> {
  if (pickKeys.length === 0) return;
  await tx
    .update(connectionFieldPicks)
    .set({ status: "live" satisfies PickStatus, updatedAt: new Date() })
    .where(
      and(
        eq(connectionFieldPicks.connectionId, connectionId),
        inArray(connectionFieldPicks.pickKey, [...pickKeys]),
        eq(connectionFieldPicks.status, "backfilling"),
      ),
    );
}
