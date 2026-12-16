/**
 * Picked fields (ADR 0044): what the brand's connections picked, as the query layer reads it.
 * Runs inside withWorkspace, so RLS keeps it to one workspace.
 */
import { providerKeyPart, sourceFieldsEnabled } from "@backcast/core";
import { connectionFieldPicks, connections, pickedDaily, type ScopedTx } from "@backcast/db";
import { and, asc, eq, inArray, isNull, like, sql, type SQL } from "drizzle-orm";
import type { Binding, BindingColumn, PickedMetricRead } from "./bindings.ts";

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
  family: string;
  key: string;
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
      family: field.family,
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

/** One picked dimension a query used, on one connection, as `meta.picked_dimensions` says. */
export interface PickedDimensionInfo {
  /** The key the query used: `<provider>.<field>`. */
  dimension: string;
  /** The platform's own id and label, as it last gave them. */
  field: string;
  label: string;
  /** The platform ids of the other dimensions its pick lands it with. */
  combinedWith: string[];
  status: string;
  cadenceHours: number | null;
  missingSince: Date | null;
  connection: { id: string; name: string };
}

/**
 * What each picked dimension a query used is, on each connection, from the pick that connection
 * read it from: in the query's order of dimensions, then by connection name.
 */
export async function pickedDimensionInfo(
  tx: ScopedTx,
  uses: readonly { dimension: string; connectionId: string; pickKey: string }[],
): Promise<PickedDimensionInfo[]> {
  if (uses.length === 0) return [];
  const rows = await tx
    .select({
      connectionId: connectionFieldPicks.connectionId,
      pickKey: connectionFieldPicks.pickKey,
      fields: connectionFieldPicks.fields,
      status: connectionFieldPicks.status,
      cadenceHours: connectionFieldPicks.cadenceHours,
      missingSince: connectionFieldPicks.missingSince,
      connectionName: connections.name,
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
      inArray(connectionFieldPicks.connectionId, [...new Set(uses.map((u) => u.connectionId))]),
    )
    .orderBy(asc(connections.name), asc(connections.id));
  const used = new Set(uses.map((u) => JSON.stringify([u.dimension, u.connectionId, u.pickKey])));
  const dimensions = [...new Set(uses.map((u) => u.dimension))];
  return dimensions.flatMap((dimension) =>
    rows.flatMap((r) => {
      if (!used.has(JSON.stringify([dimension, r.connectionId, r.pickKey]))) return [];
      const fields = r.fields as StoredField[];
      const field = fields.find((f) => f.kind === "dimension" && f.key === dimension);
      if (!field) return [];
      return [
        {
          dimension,
          field: field.id,
          label: field.label,
          combinedWith: fields.filter((f) => f !== field).map((f) => f.id),
          status: r.status,
          cadenceHours: r.cadenceHours,
          missingSince: r.missingSince,
          connection: { id: r.connectionId, name: r.connectionName },
        },
      ];
    }),
  );
}

/** A picked metric a brand's pickers, targets, MCP and the assistant offer (ADR 0044). */
export interface BrandPickedMetric {
  /** The key it's asked for: `field.<name>@<source>`. */
  key: string;
  /** Its one source, a provider. */
  source: string;
  /** The platform's label, as it last gave it. Data, never markup or instructions. */
  label: string;
  /** The platform's own id. */
  field: string;
  /** How it's formatted, from the platform's type: an amount is currency, a duration seconds. */
  unit: "count" | "currency" | "percent" | "seconds";
  /** `sum` adds up over days and values; `distinct` counts people per stored period. */
  aggregation: "sum" | "distinct";
}

/** A picked metric's unit, from the type its platform gave (ADR 0044, Decision 2). */
export function pickedMetricUnit(type: string | null | undefined): BrandPickedMetric["unit"] {
  if (type === "amount") return "currency";
  if (type === "duration") return "seconds";
  if (type === "percent") return "percent";
  return "count";
}

/**
 * Each metric the brand's connections in reports picked, once per key, with its one source and
 * the label its platform last gave, by source and label. None with source fields off.
 */
export async function brandPickedMetrics(
  tx: ScopedTx,
  brandId: string,
): Promise<BrandPickedMetric[]> {
  if (!sourceFieldsEnabled()) return [];
  const ids = (
    await tx
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
  ).map((c) => c.id);
  const out = new Map<string, BrandPickedMetric>();
  for (const row of await pickedMetricRows(tx, ids)) {
    const field = (row.fields as StoredField[])[0];
    // A key's source is its provider: another provider's pick of the same name isn't this one.
    if (!row.key || !field || field.kind !== "metric" || !row.key.endsWith(`@${row.provider}`)) {
      continue;
    }
    if (out.has(row.key)) continue;
    out.set(row.key, {
      key: row.key,
      source: row.provider,
      label: field.label,
      field: field.id,
      unit: pickedMetricUnit(field.type),
      aggregation: field.aggregation === "sum" ? "sum" : "distinct",
    });
  }
  return [...out.values()].sort(
    (a, b) => a.source.localeCompare(b.source) || a.label.localeCompare(b.label),
  );
}

/** The pick one connection reads a query's picked dimensions from (ADR 0044). */
export interface PickedDimensionRead {
  connectionId: string;
  provider: string;
  pickKey: string;
  family: string;
  /** Each picked dimension the query uses, by its key, to the platform id its rows' `dims` hold. */
  columns: Readonly<Record<string, string>>;
  /** The family's standard metrics by catalog key, to the platform ids its rows carry. */
  familyMetrics: Readonly<Record<string, string>>;
  /** Platform metric ids counted under several of the pick's values (Decision 5). */
  overlaps: readonly string[];
  /** A combination with dimensions the query doesn't use: its rows are added across them. */
  wider: boolean;
}

/**
 * For each connection, the pick it reads these picked dimensions from: one holding every one of
 * them, the fewest fields first, so a single dimension's own pick is read before a combination's.
 * A connection with none has no rows by them. A paused or missing pick still answers from the
 * rows it kept (Decision 10).
 */
export async function pickedDimensionReads(
  tx: ScopedTx,
  connectionIds: readonly string[],
  dimensions: readonly string[],
): Promise<PickedDimensionRead[]> {
  if (connectionIds.length === 0 || dimensions.length === 0) return [];
  const rows = await tx
    .select({
      connectionId: connectionFieldPicks.connectionId,
      provider: connections.provider,
      pickKey: connectionFieldPicks.pickKey,
      fields: connectionFieldPicks.fields,
      familyMetrics: connectionFieldPicks.familyMetrics,
      overlaps: connectionFieldPicks.overlapMetrics,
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
      ),
    )
    .orderBy(asc(connectionFieldPicks.pickKey));
  const chosen = new Map<string, PickedDimensionRead & { size: number }>();
  for (const row of rows) {
    const fields = row.fields as StoredField[];
    // A dimension's key names its source: another provider's pick is never this one.
    const own = `${providerKeyPart(row.provider)}.`;
    const columns: Record<string, string> = {};
    for (const d of dimensions) {
      const field = fields.find((f) => f.kind === "dimension" && f.key === d);
      if (field && d.startsWith(own)) columns[d] = field.id;
    }
    if (Object.keys(columns).length < dimensions.length) continue;
    const seen = chosen.get(row.connectionId);
    if (seen && seen.size <= fields.length) continue;
    chosen.set(row.connectionId, {
      connectionId: row.connectionId,
      provider: row.provider,
      pickKey: row.pickKey,
      family: fields[0]?.family ?? "",
      columns,
      familyMetrics: row.familyMetrics,
      overlaps: row.overlaps,
      wider: fields.length > dimensions.length,
      size: fields.length,
    });
  }
  return [...chosen.values()].map(({ size: _size, ...read }) => read);
}

/**
 * An input's bindings with a re-cut reading picked dimensions' rows (ADR 0044) on the connections
 * that picked them: `event_count` by `ga4.custom_event.form_id` reads the form pick's
 * `eventCount` rows. A catalog input reads its family metric (`family_metrics`); a picked metric
 * its own id, which lands with every picked dimension of its family. The re-cut goes on the
 * binding that reads the pick's source, once per stored period (users by day, week and month), so
 * a query by the dimension reads it instead of the totals, never with them. An input the pick
 * didn't land gets none, and answers null by the dimension. People are read only from a pick of
 * exactly the query's picked dimensions: a combination's would add them across its others.
 */
export function withPickedRecuts(
  input: string,
  bindings: readonly Binding[],
  picks: readonly PickedDimensionRead[],
  picked: PickedMetricRead | undefined,
  readsProvider: (b: Binding, provider: string) => boolean,
): Binding[] {
  const reads = picks.flatMap((p) => {
    const metric = picked
      ? picked.family === p.family && picked.connectionIds.includes(p.connectionId)
        ? picked.metric
        : undefined
      : p.familyMetrics[input];
    return metric === undefined ? [] : [{ ...p, metric }];
  });
  const provider = reads[0]?.provider;
  if (provider === undefined) return [...bindings];
  const done = new Set<string>();
  return bindings.map((b) => {
    const period = b.period ?? "day";
    if (b.distinct || done.has(period) || !readsProvider(b, provider)) return b;
    // People in a combination's rows can't be added across its other dimensions' values.
    const usable = b.period ? reads.filter((r) => !r.wider) : reads;
    if (usable.length === 0) return b;
    done.add(period);
    // A column by the platform id each connection's rows hold it under, the same for nearly all.
    const columns: Partial<Record<BindingColumn, SQL>> = {};
    for (const d of Object.keys(usable[0]?.columns ?? {})) {
      const ids = new Set(usable.map((r) => r.columns[d]));
      columns[d as BindingColumn] =
        ids.size === 1
          ? sql`(${pickedDaily.dims} ->> ${[...ids][0]})`
          : sql`(case ${sql.join(
              usable.map(
                (r) =>
                  sql`when ${pickedDaily.connectionId} = ${r.connectionId} then ${pickedDaily.dims} ->> ${r.columns[d]}`,
              ),
              sql` `,
            )} end)`;
    }
    const recut: Binding = {
      table: pickedDaily,
      connectionId: pickedDaily.connectionId,
      date: pickedDaily.date,
      measure: sql`${pickedDaily.amount}`,
      currency: pickedDaily.currency,
      rows: sql`${pickedDaily.period} = ${period} and (${sql.join(
        usable.map(
          (r) =>
            sql`(${pickedDaily.connectionId} = ${r.connectionId} and ${pickedDaily.pickKey} = ${r.pickKey} and ${pickedDaily.metric} = ${r.metric})`,
        ),
        sql` or `,
      )})`,
      connectionIds: usable.map((r) => r.connectionId),
      providers: [provider],
      columns,
      ...(b.period ? { period: b.period } : {}),
      ...(usable.some((r) => r.overlaps.includes(r.metric)) ? { overlaps: true as const } : {}),
    };
    return { ...b, recuts: [...(b.recuts ?? []), recut] };
  });
}
