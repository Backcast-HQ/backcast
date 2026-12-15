/**
 * Metrics for efforts (ADR 0011, 0042): only the campaigns, sends and flows linked to them. Internal
 * to the semantic layer, for targets on efforts; the query API has no effort filter.
 *
 * - A sourced key (`spend@meta-ads`) or a blend reads that source, or the blend's parts, cut to the
 *   links.
 * - A bare key is the effort's own: each of its links' sources the metric can be read from for an
 *   effort, with each source's value as a part. Links all on one platform read that one source.
 *   Links on several are the effort's blend, the team's explicit choice in linking them (ADR 0042,
 *   settled answer 4): a sum adds the parts, a rate is a ratio of its parts' sums. Nothing else is
 *   ever added across sources.
 * - A metric whose rows aren't any campaign's, send's or flow's (a store's net sales, a site's
 *   sessions) can't be read for an effort: it answers null, with `not_by_dimension` naming
 *   `effort`.
 */
import { isBlendKey, type BlendDefinition } from "@backcast/core";
import { brands, connections, effortLinks, efforts, type ScopedTx } from "@backcast/db";
import { and, eq, inArray } from "drizzle-orm";
import { blendOverlap, blendValue, queryBlendedMetrics } from "./blends.ts";
import { getMetric, isRate } from "./catalog.ts";
import { EFFORT_DIMENSION, scopeConnections, type EffortScope } from "./effort-scope.ts";
import {
  addDays,
  cellKey,
  dayIn,
  QueryError,
  UUID,
  type MetricQuery,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";
import {
  effortSources,
  parseSourcedKey,
  querySourcedMetrics,
  SOURCE_SEPARATOR,
  type SourcedResult,
} from "./sources.ts";

/**
 * The links of the brand's efforts asked for. Throws `not_found` for an effort that isn't the
 * brand's (or isn't in this workspace, which RLS hides).
 */
export async function loadEffortScope(
  tx: ScopedTx,
  brandId: string,
  effortIds: readonly string[],
): Promise<EffortScope> {
  const ids = [...new Set(effortIds.map((id) => id.toLowerCase()))];
  for (const id of ids) if (!UUID.test(id)) throw new QueryError(`${id} is not an effort id`);
  if (!UUID.test(brandId)) throw new QueryError(`${brandId} is not a brand id`);
  if (ids.length === 0) return { links: [] };
  const found = await tx
    .select({ id: efforts.id })
    .from(efforts)
    .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, ids)));
  if (found.length !== ids.length) throw new QueryError("no such effort", "not_found");
  const links = await tx
    .select({
      connectionId: effortLinks.connectionId,
      objectType: effortLinks.objectType,
      externalId: effortLinks.externalId,
    })
    .from(effortLinks)
    .where(and(eq(effortLinks.brandId, brandId), inArray(effortLinks.effortId, ids)));
  return { links };
}

/**
 * The platforms an effort's links are on, among the brand's connections in reports, sorted: one is
 * read as that source, several as the effort's blend.
 */
export async function effortProviders(
  tx: ScopedTx,
  brandId: string,
  scope: EffortScope,
): Promise<string[]> {
  const ids = scopeConnections(scope);
  if (ids.length === 0) return [];
  const rows = await tx
    .selectDistinct({ provider: connections.provider })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.inReports, true),
        inArray(connections.id, ids),
      ),
    );
  return rows.map((r) => r.provider).sort();
}

/** How a bare key reads for an effort: its parts, and the blend they make. */
export interface EffortBlend {
  /** The bare key asked for. */
  metric: string;
  /** Each part, a sourced key: one per source of the effort's links the metric reads. */
  parts: string[];
  /**
   * What the value is made of, as a blend: the one part, a sum of the parts, or, for a rate on
   * several sources, the ratio of its inputs' sums. Null when no part reads it.
   */
  definition: BlendDefinition | null;
}

export interface EffortResult extends SourcedResult {
  /** Each bare key asked for, read as the effort's own. */
  effortBlends: EffortBlend[];
  /** The platforms the effort's links are on, in reports. */
  providers: string[];
}

const sourced = (metric: string, source: string) => `${metric}${SOURCE_SEPARATOR}${source}`;

/** A bare key's parts and blend over the effort's sources. */
export function effortBlend(metric: string, providers: readonly string[]): EffortBlend {
  const definition = getMetric(metric);
  if (!definition) throw new QueryError(`unknown metric ${metric}`);
  const sources = effortSources(metric).filter((p) => providers.includes(p));
  const parts = sources.map((p) => sourced(metric, p));
  if (sources.length === 0) return { metric, parts, definition: null };
  // One source is that source's own value, a rate included.
  if (!isRate(definition) || sources.length === 1) {
    return { metric, parts, definition: { kind: "sum", parts } };
  }
  if (definition.pairedOn || definition.pairedRows) {
    throw new QueryError(
      `${metric} reads only rows paired on another input, so it can't be added across ${sources.join(", ")}: set it on one source`,
    );
  }
  return {
    metric,
    parts,
    definition: {
      kind: "ratio",
      numerator: sources.map((p) => sourced(definition.numerator, p)),
      denominator: sources.map((p) => sourced(definition.denominator, p)),
      multiplier: definition.multiplier,
    },
  };
}

/** The keys a definition reads. */
const readsOf = (def: BlendDefinition | null): string[] =>
  def === null ? [] : def.kind === "sum" ? [...def.parts] : [...def.numerator, ...def.denominator];

/**
 * Answers metrics for efforts (see the file's comment). Each row carries, under `parts`, each
 * bare key's part per source and each blend's parts, as blends do. Warnings name the key asked for.
 */
export async function queryEffortMetrics(
  tx: ScopedTx,
  query: MetricQuery & { effortIds: readonly string[] },
): Promise<EffortResult> {
  const { effortIds, ...rest } = query;
  const scope = await loadEffortScope(tx, query.brandId, effortIds);
  const providers = await effortProviders(tx, query.brandId, scope);
  const bare = query.metrics.filter((k) => !isBlendKey(k) && parseSourcedKey(k) === null);
  const blends = bare.map((k) => effortBlend(k, providers));
  // A sourced key reads only where the effort can be cut from that source and has links on it.
  const warnings: QueryWarning[] = [];
  const asked = query.metrics.filter((key) => {
    if (bare.includes(key)) return false;
    const parsed = parseSourcedKey(key);
    if (!parsed) return true; // a blend: its parts say for themselves
    const { metric, source } = parsed;
    if (!effortSources(metric).includes(source)) {
      warnings.push({
        code: "not_by_dimension",
        metric: key,
        input: metric,
        dimension: EFFORT_DIMENSION,
      });
      return false;
    }
    if (providers.includes(source)) return true;
    warnings.push({
      code: "unbound_metric",
      metric: key,
      input: metric,
      reason: `none of the effort's campaigns, sends or flows is on ${source}`,
    });
    return false;
  });
  const read = [
    ...new Set([...asked, ...blends.flatMap((b) => [...b.parts, ...readsOf(b.definition)])]),
  ];
  const unreadable = new Set(bare.filter((k) => effortSources(k).length === 0));
  for (const b of blends) {
    if (b.definition !== null) continue;
    warnings.push(
      unreadable.has(b.metric)
        ? {
            code: "not_by_dimension",
            metric: b.metric,
            input: b.metric,
            dimension: EFFORT_DIMENSION,
          }
        : {
            code: "unbound_metric",
            metric: b.metric,
            input: b.metric,
            reason: "none of the effort's campaigns, sends or flows is on a source of it",
          },
    );
  }
  const sub = { ...rest, metrics: read, effort: scope };
  const result =
    read.length === 0
      ? null
      : read.some(isBlendKey)
        ? await queryBlendedMetrics(tx, sub)
        : await querySourcedMetrics(tx, sub);
  if (result === null) {
    // Nothing the effort can read: no rows, as for a metric with no source.
    const [brand] = await tx
      .select({ tz: brands.reportingTimeZone, currency: brands.reportingCurrency })
      .from(brands)
      .where(eq(brands.id, query.brandId));
    if (!brand) throw new QueryError(`brand ${query.brandId} not found`, "not_found");
    const yesterday = addDays(dayIn(brand.tz, query.now ?? new Date()), -1);
    return {
      rows: [],
      periods: [],
      completeThrough: query.to < yesterday ? query.to : yesterday,
      currency: brand.currency,
      timeZone: brand.tz,
      warnings,
      sources: [],
      effortBlends: blends,
      providers,
    };
  }
  // A read that's null for want of a rate, a dimension or a period nulls what it's part of.
  const blocked = new Set(
    result.warnings.flatMap((w) =>
      w.code === "not_by_dimension" || w.code === "not_by_period" ? [w.metric] : [],
    ),
  );
  for (const w of result.warnings) {
    warnings.push(w);
    if (w.code !== "not_by_dimension" && w.code !== "not_by_period") continue;
    for (const b of blends) {
      if (readsOf(b.definition).includes(w.metric) || b.parts.includes(w.metric)) {
        warnings.push({ ...w, metric: b.metric, input: w.metric });
      }
    }
  }
  const rows = result.rows.map((row) => {
    const out: PeriodRow = {
      from: row.from,
      to: row.to,
      ...(row.dimensions ? { dimensions: row.dimensions } : {}),
      values: {},
      parts: { ...row.parts },
    };
    for (const key of query.metrics) {
      const blend = blends.find((b) => b.metric === key);
      if (!blend) {
        out.values[key] = row.values[key] ?? null;
        continue;
      }
      const parts: Record<string, string | null> = {};
      for (const p of blend.parts) parts[p] = row.values[p] ?? null;
      (out.parts as Record<string, Record<string, string | null>>)[key] = parts;
      const reads = readsOf(blend.definition);
      const values = Object.fromEntries(reads.map((k) => [k, row.values[k] ?? null]));
      const stopped = reads.some(
        (k) => blocked.has(k) || result.unconverted?.has(cellKey(row, k)) === true,
      );
      out.values[key] =
        blend.definition === null || stopped ? null : blendValue(blend.definition, values);
    }
    if (Object.keys(out.parts ?? {}).length === 0) delete out.parts;
    return out;
  });
  // Each platform credits itself: an effort adding more than one's claims can count one twice.
  for (const b of blends) {
    const overlap = b.definition ? blendOverlap(b.definition) : [];
    if (overlap.length > 1) {
      warnings.push({ code: "attribution_overlap", metric: b.metric, providers: overlap });
    }
  }
  const keep = new Set(query.metrics);
  return {
    ...result,
    rows,
    warnings: dedupe(
      warnings.filter((w) => !("metric" in w) || keep.has(w.metric) || isPart(w.metric)),
    ),
    effortBlends: blends,
    providers,
  };

  function isPart(key: string): boolean {
    return blends.some((b) => b.parts.includes(key));
  }
}

function dedupe(warnings: QueryWarning[]): QueryWarning[] {
  const seen = new Set<string>();
  return warnings.filter((w) => {
    const id = JSON.stringify(w);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
