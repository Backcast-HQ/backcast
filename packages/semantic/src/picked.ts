/**
 * Picked fields (ADR 0044): what the brand's connections picked, as the query layer reads it.
 * Runs inside withWorkspace, so RLS keeps it to one workspace.
 */
import { connectionFieldPicks, connections, type ScopedTx } from "@backcast/db";
import { and, asc, eq, inArray, isNull, like } from "drizzle-orm";
import type { PickedMetricRead } from "./bindings.ts";

/** One picked metric on one connection, as `meta.picked_fields` describes it. */
export interface PickedMetricInfo {
  /** The key asked for: `field.<name>@<source>`. */
  metric: string;
  /** The platform's own id and label, as it last gave them. */
  field: string;
  label: string;
  type: string | null;
  unit: string | null;
  aggregation: string | null;
  status: string;
  cadenceHours: number | null;
  missingSince: Date | null;
  connection: { id: string; name: string };
}

interface StoredField {
  id: string;
  kind: string;
  label: string;
  type?: string;
  unit?: string;
  aggregation?: string;
}

/** The brand's picked metrics on these connections, each by the key it's asked for. */
async function pickedMetricRows(tx: ScopedTx, connectionIds: readonly string[]) {
  if (connectionIds.length === 0) return [];
  return tx
    .select({
      key: connectionFieldPicks.key,
      fields: connectionFieldPicks.fields,
      status: connectionFieldPicks.status,
      cadenceHours: connectionFieldPicks.cadenceHours,
      missingSince: connectionFieldPicks.missingSince,
      connectionId: connections.id,
      connectionName: connections.name,
      provider: connections.provider,
    })
    .from(connectionFieldPicks)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionFieldPicks.workspaceId),
        eq(connections.id, connectionFieldPicks.connectionId),
      ),
    )
    .where(
      and(
        inArray(connectionFieldPicks.connectionId, [...connectionIds]),
        isNull(connections.removedAt),
        like(connectionFieldPicks.key, "field.%"),
      ),
    )
    .orderBy(asc(connections.name), asc(connections.id));
}

/**
 * What the query layer reads for each picked metric the connections picked, by its key without a
 * source. Each connection's pick of it says the platform's id and how it adds up; picks of one
 * key on one source share both (ADR 0044, Decision 3).
 */
export async function pickedMetricReads(
  tx: ScopedTx,
  connectionIds: readonly string[],
): Promise<Map<string, PickedMetricRead>> {
  const reads = new Map<string, PickedMetricRead>();
  for (const row of await pickedMetricRows(tx, connectionIds)) {
    const at = row.key?.lastIndexOf("@") ?? -1;
    const parsed = row.key && at > 0 ? { metric: row.key.slice(0, at) } : null;
    const field = (row.fields as StoredField[])[0];
    if (!parsed || !field || field.kind !== "metric" || !row.key?.endsWith(`@${row.provider}`)) {
      continue;
    }
    const read = reads.get(parsed.metric);
    if (read) {
      reads.set(parsed.metric, {
        ...read,
        connectionIds: [...read.connectionIds, row.connectionId],
        providers: [...new Set([...read.providers, row.provider])],
      });
      continue;
    }
    reads.set(parsed.metric, {
      metric: field.id,
      connectionIds: [row.connectionId],
      providers: [row.provider],
      amount: field.type === "amount",
      aggregation: field.aggregation === "sum" ? "sum" : "distinct",
    });
  }
  return reads;
}

/** Each picked metric key asked for, on the brand's connections in reports that picked it. */
export async function pickedMetricInfo(
  tx: ScopedTx,
  brandId: string,
  keys: readonly string[],
): Promise<PickedMetricInfo[]> {
  if (keys.length === 0) return [];
  const ids = (
    await tx
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
  ).map((c) => c.id);
  const rows = await pickedMetricRows(tx, ids);
  return keys.flatMap((key) =>
    rows
      // A key's source is its provider: another provider's pick of the same name isn't this one.
      .filter((r) => r.key === key && key.endsWith(`@${r.provider}`))
      .map((r) => {
        const field = (r.fields as StoredField[])[0] as StoredField;
        return {
          metric: key,
          field: field.id,
          label: field.label,
          type: field.type ?? null,
          unit: field.unit ?? null,
          aggregation: field.aggregation ?? null,
          status: r.status,
          cadenceHours: r.cadenceHours,
          missingSince: r.missingSince,
          connection: { id: r.connectionId, name: r.connectionName },
        };
      }),
  );
}
