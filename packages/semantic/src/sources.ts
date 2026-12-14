/**
 * Sourced metric keys (ADR 0042): Backcast never adds two sources together, so a metric is asked
 * for with the one source it reads, `<metric>@<source>`. A source is a provider (`spend@meta-ads`,
 * `revenue@shopify`), its accounts added as before (ADR 0002). For a generic connector (a sheet, a
 * CSV file) the source is the connection, by id (`custom.offline_leads@<connection id>`).
 *
 * Behind the `sourced_metrics` flag (BACKCAST_SOURCED_METRICS) until ADR 0042's stack is built:
 * bare keys answer as they do today.
 */
import { adReach, connections, customDaily, type ScopedTx } from "@backcast/db";
import { mappings } from "@backcast/warehouse";
import { and, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { resolveInput, type Binding, type BrandChoices } from "./bindings.ts";
import {
  baseInput,
  getMetric,
  inputsOf,
  isCustomMetricKey,
  isRate,
  REVENUE_SCOPES,
  type RevenueScope,
} from "./catalog.ts";
import { isPeriodInput } from "./period.ts";
import {
  QueryError,
  queryMetrics,
  UUID,
  type MetricQuery,
  type MetricResult,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";

/** Joins a metric to its source: `spend@meta-ads`. */
export const SOURCE_SEPARATOR = "@";

export interface SourcedKey {
  metric: string;
  source: string;
}

/** The metric and source of a sourced key; null for a bare key. */
export function parseSourcedKey(key: string): SourcedKey | null {
  const at = key.indexOf(SOURCE_SEPARATOR);
  if (at <= 0 || at === key.length - 1 || key.indexOf(SOURCE_SEPARATOR, at + 1) !== -1) {
    return null;
  }
  return { metric: key.slice(0, at), source: key.slice(at + 1) };
}

export const isSourcedKey = (key: string): boolean => parseSourcedKey(key) !== null;

/** The providers whose streams land in a table, from the warehouse mappings. */
const tableProviders = (table: PgTable): string[] => [
  ...new Set(mappings.allMappings.filter((m) => m.table === table).map((m) => m.provider)),
];

/**
 * Providers whose numbers are only how they arrived (Sheets, CSV): every one that lands in
 * wh.custom_daily. Each of their connections is its own source (ADR 0042, amending ADR 0015).
 */
export const genericProviders = (): string[] => tableProviders(customDaily);

/**
 * The providers a binding reads: the ones it names (ADR 0032), or else every provider whose
 * streams land in its table. Empty only for a table nothing lands in, which the binding test
 * refuses.
 */
export function bindingSources(b: Binding): string[] {
  return b.providers ? [...b.providers] : tableProviders(b.table);
}

// Choices that bind every input a brand's choices bind (ADR 0013, 0016, 0032), so a metric's
// sources don't depend on what one brand has picked.
const NO_ID = "00000000-0000-0000-0000-000000000000";
const EVERY_CHOICE: BrandChoices = {
  leadEvents: ["lead"],
  purchaseActions: [{ connectionId: NO_ID, actionId: "purchase" }],
  leadActions: [{ connectionId: NO_ID, actionId: "lead" }],
};

/** An input's sources under one revenue scope: the providers of every binding it reads. */
function scopedSources(input: string, scope: RevenueScope): Set<string> {
  if (isPeriodInput(input)) return new Set(tableProviders(adReach));
  const resolved = resolveInput(input, scope, "net", EVERY_CHOICE);
  if ("unbound" in resolved) return new Set();
  return new Set(resolved.bindings.flatMap(bindingSources));
}

/**
 * The sources revenue and orders read as the whole store (Shopify). Every other source's revenue
 * is its own claim: the source replaces the revenue scope (ADR 0042).
 */
const storeSources = (): Set<string> => scopedSources("revenue", "whole_store");

/** An input's sources, under either scope. */
function inputSources(input: string): Set<string> {
  const out = new Set<string>();
  for (const scope of REVENUE_SCOPES) for (const p of scopedSources(input, scope)) out.add(p);
  return out;
}

/**
 * The sources a catalog metric can be asked for with, sorted: for an input, the providers it's
 * bound on; for a rate, those where both its parts (and the input it pairs on) are. Empty for an
 * input with no binding yet, and for a rate whose parts never share a source (cost per lead: ad
 * spend over GA4's leads), which only a team's blend can answer. Generic connectors' sources are
 * connections, not providers, so they're never listed. Undefined for a key not in the catalog.
 */
export function metricSources(key: string): string[] | undefined {
  const metric = getMetric(key);
  if (!metric) return undefined;
  const generic = genericProviders();
  const parts = isRate(metric)
    ? [
        ...new Set([
          ...inputsOf(metric).map(baseInput),
          ...(metric.pairedOn ? [metric.pairedOn] : []),
        ]),
      ]
    : [metric.key];
  const [first = new Set<string>(), ...rest] = parts.map(inputSources);
  return [...first].filter((p) => !generic.includes(p) && rest.every((s) => s.has(p))).sort();
}

/** Why a sourced key can't be asked for, or null when it can. */
export function sourcedKeyProblem(key: string): string | null {
  const parsed = parseSourcedKey(key);
  if (!parsed) return `${key} names no source: ask for it as <metric>@<source>`;
  const { metric, source } = parsed;
  if (isCustomMetricKey(metric)) {
    return UUID.test(source) ? null : `${key}: a custom metric's source is its connection's id`;
  }
  const sources = metricSources(metric);
  if (sources === undefined) return `unknown metric ${metric}`;
  if (sources.includes(source)) return null;
  if (sources.length > 0) return `${metric} has no source ${source}: it has ${sources.join(", ")}`;
  const definition = getMetric(metric);
  const split =
    definition !== undefined &&
    isRate(definition) &&
    inputsOf(definition).every((i) => inputSources(baseInput(i)).size > 0);
  return split
    ? `${metric} divides one source by another, so only a blend can answer it (ADR 0042)`
    : `${metric} has no source yet`;
}

/**
 * Answers sourced keys (ADR 0042): each source is read on its own, on the brand's connections of
 * that provider (or that one connection), so no value ever adds two. Every source's answer stops
 * at the same complete day, the earliest of theirs, so the rows line up. A source the brand has
 * no connection of in reports answers null, with an `unbound_metric` warning saying so, never 0.
 * Warnings name the sourced key.
 */
export async function querySourcedMetrics(tx: ScopedTx, query: MetricQuery): Promise<MetricResult> {
  for (const key of query.metrics) {
    const problem = sourcedKeyProblem(key);
    if (problem) throw new QueryError(problem);
  }
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(and(eq(connections.brandId, query.brandId), eq(connections.inReports, true)));
  const generic = genericProviders();
  const store = storeSources();

  // One read per source, with its keys by the metric each asks for.
  const bySource = new Map<string, Map<string, string>>();
  for (const key of query.metrics) {
    const { metric, source } = parseSourcedKey(key) as SourcedKey;
    bySource.set(source, (bySource.get(source) ?? new Map<string, string>()).set(metric, key));
  }
  const { revenueBasis, revenueScope: _ignored, ...rest } = query;
  const reads = [...bySource].map(([source, keys]) => {
    const isConnection = UUID.test(source);
    const ids = accounts
      .filter((a) =>
        isConnection
          ? a.id.toLowerCase() === source.toLowerCase() && generic.includes(a.provider)
          : a.provider === source,
      )
      .map((a) => a.id);
    // The source decides the revenue scope; a basis is only the store's.
    const scope: RevenueScope = isConnection || store.has(source) ? "whole_store" : "attributed";
    const sub: MetricQuery = {
      ...rest,
      metrics: [...keys.keys()],
      connectionIds: ids,
      revenueScope: scope,
      ...(revenueBasis && scope === "whole_store" ? { revenueBasis } : {}),
    };
    return { source, keys, ids, sub };
  });

  let results = await Promise.all(reads.map((r) => queryMetrics(tx, r.sub)));
  // The same complete day for every source, or their rows wouldn't line up.
  const through = results.reduce(
    (min, r) => (r.completeThrough < min ? r.completeThrough : min),
    query.to,
  );
  if (through >= query.from) {
    results = await Promise.all(
      reads.map((r, i) => {
        const done = results[i] as MetricResult;
        if (done.completeThrough <= through) return done;
        const periods = query.periods
          ?.filter((p) => p.from <= through)
          .map((p) => ({ from: p.from, to: p.to < through ? p.to : through }));
        return queryMetrics(tx, { ...r.sub, to: through, ...(periods ? { periods } : {}) });
      }),
    );
  }
  const shape = results.find((r) => r.completeThrough === through) ?? (results[0] as MetricResult);
  const answer = { currency: shape.currency, timeZone: shape.timeZone, completeThrough: through };
  if (through < query.from) return { ...answer, rows: [], periods: [], warnings: merged() };

  // Each period's rows, one per group either source has, every key null where its source has none.
  const byPeriod = new Map(
    shape.periods.map((p) => [`${p.from}|${p.to}`, new Map<string, PeriodRow>()]),
  );
  results.forEach((result, i) => {
    const read = reads[i] as (typeof reads)[number];
    for (const row of result.rows) {
      const rows = byPeriod.get(`${row.from}|${row.to}`);
      if (!rows) continue;
      const id = JSON.stringify(row.dimensions ?? null);
      let out = rows.get(id);
      if (!out) {
        out = {
          from: row.from,
          to: row.to,
          ...(row.dimensions ? { dimensions: row.dimensions } : {}),
          values: Object.fromEntries(query.metrics.map((k) => [k, null])),
        };
        rows.set(id, out);
      }
      for (const [metric, key] of read.keys) out.values[key] = row.values[metric] ?? null;
    }
  });
  const by = query.groupBy;
  const groupOf = (row: PeriodRow) => (by === undefined ? null : (row.dimensions?.[by] ?? null));
  const rows = [...byPeriod.values()].flatMap((rows) =>
    [...rows.values()].sort((a, b) => {
      const [x, y] = [groupOf(a), groupOf(b)];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return x.localeCompare(y);
    }),
  );
  return { ...answer, rows, periods: shape.periods, warnings: merged() };

  /** Each source's warnings, naming the sourced key; a source the brand lacks says so. */
  function merged(): QueryWarning[] {
    const out: QueryWarning[] = [];
    const seen = new Set<string>();
    const add = (w: QueryWarning) => {
      const id = JSON.stringify(w);
      if (seen.has(id)) return;
      seen.add(id);
      out.push(w);
    };
    results.forEach((result, i) => {
      const read = reads[i] as (typeof reads)[number];
      const missing = read.ids.length === 0;
      if (missing) {
        for (const [metric, key] of read.keys) {
          add({
            code: "unbound_metric",
            metric: key,
            input: metric,
            reason: UUID.test(read.source)
              ? `connection ${read.source} isn't one of the brand's sheets or files in reports`
              : `the brand has no ${read.source} connection in reports`,
          });
        }
      }
      for (const w of result.warnings) {
        if (!("metric" in w)) add(w);
        else if (!missing) add({ ...w, metric: read.keys.get(w.metric) ?? w.metric });
      }
    });
    return out;
  }
}
