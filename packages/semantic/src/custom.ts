/**
 * Where custom metrics come from (ADR 0015): the brand's sheet and CSV connections whose number
 * columns make each `custom.` key. One key across a brand's sheets is one metric, summed, so this
 * says which connections feed it. Runs inside withWorkspace, so RLS keeps it to one workspace.
 */
import { connections, customDaily, type ScopedTx } from "@backcast/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { CUSTOM_METRIC_PREFIX, isCustomMetricKey } from "./catalog.ts";

export interface CustomMetricSource {
  /** The connection's id and display name. */
  id: string;
  name: string;
  provider: string;
  /** Whether queries read it: off leaves it out of every answer. */
  inReports: boolean;
  /** The column's header in this connection, as last loaded. */
  header: string;
}

export interface CustomMetricSources {
  /** The metric's key, `custom.` and the header's key. */
  metric: string;
  /** The connections with loaded rows for it, by name. */
  connections: CustomMetricSource[];
}

/**
 * Each custom metric the brand's connections have loaded rows for, by key, with the connections
 * that feed it. With `metrics`, only those keys, each listed even when nothing feeds it. Removed
 * connections aren't listed.
 */
export async function customMetricSources(
  tx: ScopedTx,
  brandId: string,
  metrics?: readonly string[],
): Promise<CustomMetricSources[]> {
  const wanted = metrics?.filter(isCustomMetricKey);
  if (wanted && wanted.length === 0) return [];
  const keys = wanted?.map((m) => m.slice(CUSTOM_METRIC_PREFIX.length));
  const rows = await tx
    .select({
      metric: customDaily.metric,
      id: connections.id,
      name: connections.name,
      provider: connections.provider,
      inReports: connections.inReports,
      // The header on the latest day loaded: a renamed header that makes the same key reads new.
      header: sql<string>`(array_agg(${customDaily.label} order by ${customDaily.date} desc))[1]`,
    })
    .from(customDaily)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, customDaily.workspaceId),
        eq(connections.id, customDaily.connectionId),
      ),
    )
    .where(
      and(
        eq(connections.brandId, brandId),
        isNull(connections.removedAt),
        keys ? inArray(customDaily.metric, keys) : undefined,
      ),
    )
    .groupBy(
      customDaily.metric,
      connections.id,
      connections.name,
      connections.provider,
      connections.inReports,
    )
    .orderBy(asc(customDaily.metric), asc(connections.name), asc(connections.id));
  const byMetric = new Map<string, CustomMetricSource[]>(
    (wanted ?? []).map((m) => [m, [] as CustomMetricSource[]]),
  );
  for (const { metric, ...source } of rows) {
    const key = `${CUSTOM_METRIC_PREFIX}${metric}`;
    byMetric.set(key, [...(byMetric.get(key) ?? []), source]);
  }
  const listed = [...byMetric].map(([metric, sources]) => ({ metric, connections: sources }));
  return wanted ? listed : listed.sort((a, b) => a.metric.localeCompare(b.metric));
}
