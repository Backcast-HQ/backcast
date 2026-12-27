/**
 * Sourced metric keys (ADR 0042): Backcast never adds two sources together, so a metric is asked
 * for with the one source it reads, `<metric>@<source>`. A source is a provider (`spend@meta-ads`,
 * `revenue@shopify`), its accounts added as before (ADR 0002). For a generic connector (a sheet, a
 * CSV file) the source is the connection, by id (`custom.offline_leads@<connection id>`).
 * The query API refuses a bare key (`runQuery`); the semantic layer still reads one for what a
 * total Backcast used to show was (the move to sources' old value beside an offer).
 */
import { connections, customDaily, type ScopedTx } from "@backcast/db";
import { mappings } from "@backcast/warehouse";
import { and, asc, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { effortObjectOf, resolveInput, type Binding, type BrandChoices } from "./bindings.ts";
import {
  baseInput,
  getMetric,
  inputsOf,
  isCustomMetricKey,
  isPickedMetricKey,
  isRate,
  pairsOf,
  REVENUE_SCOPES,
  type MetricDefinition,
  type RevenueScope,
} from "./catalog.ts";
import { customMetricSources } from "./custom.ts";
import { isPeriodInput, periodTable } from "./period.ts";
import {
  cellKey,
  filtersOf,
  MAX_UNNAMED,
  QueryError,
  queryMetrics,
  UUID,
  type LookupRead,
  type PickedDimensionUse,
  type MetricQuery,
  type MetricResult,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";
import { inOrder } from "./in-order.ts";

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
  ...new Set(mappings.tableFeeds.filter((m) => m.table === table).map((m) => m.provider)),
];

/**
 * Providers whose numbers are only how they arrived (Sheets, CSV): every one that lands in
 * wh.custom_daily. Each of their connections is its own source (ADR 0042, amending ADR 0015).
 */
export const genericProviders = (): string[] => tableProviders(customDaily);

/**
 * The providers a binding reads: the ones it names (ADR 0032), or else every provider whose
 * streams land in its table, narrowed to those whose rows carry its measure where only some do
 * (`sources`: ThruPlays are Meta's alone). Empty only for a table nothing lands in, which the
 * binding test refuses.
 */
export function bindingSources(b: Binding): string[] {
  const read = b.providers ? [...b.providers] : tableProviders(b.table);
  return b.sources ? read.filter((p) => b.sources?.includes(p)) : read;
}

// Choices that bind every input a brand's choices bind (ADR 0013, 0016, 0032), so a metric's
// sources don't depend on what one brand has picked.
const NO_ID = "00000000-0000-0000-0000-000000000000";
const EVERY_CHOICE: BrandChoices = {
  leadEvents: ["lead"],
  leadCallRule: "all_calls",
  leadForms: "all_submissions",
  purchaseActions: [{ connectionId: NO_ID, actionId: "purchase" }],
  leadActions: [{ connectionId: NO_ID, actionId: "lead" }],
};

/** An input's sources under one revenue scope: the providers of every binding it reads. */
function scopedSources(input: string, scope: RevenueScope): Set<string> {
  if (isPeriodInput(input)) return new Set(tableProviders(periodTable(input)));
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

/** The sources a rate never reads (`notFrom`, ADR 0058): none for an input. */
const notFromOf = (metric: MetricDefinition): readonly string[] =>
  isRate(metric) ? (metric.notFrom ?? []) : [];

/**
 * The sources a catalog metric can be asked for with, sorted: for an input, the providers it's
 * bound on; for a rate, those where both its parts (and the input it pairs on) are. Empty for an
 * input with no binding yet, and for a rate whose parts never share a source (cost per lead: ad
 * spend over GA4's leads), which only a team's custom metric can answer. Generic connectors' sources are
 * connections, not providers, so they're never listed. Undefined for a key not in the catalog.
 */
export function metricSources(key: string): string[] | undefined {
  const metric = getMetric(key);
  if (!metric) return undefined;
  const generic = genericProviders();
  const parts = isRate(metric)
    ? [...new Set([...inputsOf(metric).map(baseInput), ...pairsOf(metric)])]
    : [metric.key];
  const [first = new Set<string>(), ...rest] = parts.map(inputSources);
  const not = notFromOf(metric);
  return [...first]
    .filter((p) => !generic.includes(p) && !not.includes(p) && rest.every((s) => s.has(p)))
    .sort();
}

/**
 * The sources a bare catalog key reads for a brand that has `providers` in reports, under a revenue
 * scope (the bare key's default, the whole store, unless given): each provider any of its bindings
 * reads, every part's for a rate. Empty when a part reads none of them, so the key has no value
 * there. More than one is a total Backcast made of several sources (ADR 0042), which a starter
 * turns into a key per source.
 */
export function bareKeyReads(
  key: string,
  providers: ReadonlySet<string>,
  scope: RevenueScope = "whole_store",
): string[] {
  const metric = getMetric(key);
  if (!metric) return [];
  const generic = genericProviders();
  const parts = isRate(metric)
    ? [...new Set([...inputsOf(metric).map(baseInput), ...pairsOf(metric)])]
    : [metric.key];
  const each = parts.map((part) =>
    [...scopedSources(part, scope)].filter((p) => providers.has(p) && !generic.includes(p)),
  );
  if (each.some((read) => read.length === 0)) return [];
  const not = notFromOf(metric);
  return [...new Set(each.flat())].filter((p) => !not.includes(p)).sort();
}

/**
 * The sources a catalog metric can be read from for an effort (ADR 0011, 0042): those of its
 * sources where every binding of every input it reads there is per campaign, send or flow, so the
 * effort's links pick its rows. Spend, clicks, a platform's own conversions and revenue, and
 * Klaviyo's sends and flows can; a store's sales, a site's sessions and a platform's reach can't.
 * A rate needs both parts (and the input it pairs on) cut on the same source. Sorted; empty for
 * a metric no effort can read, or one not in the catalog.
 */
export function effortSources(key: string): string[] {
  const metric = getMetric(key);
  if (!metric) return [];
  const store = storeSources();
  return (metricSources(key) ?? []).filter((source) => {
    const scope: RevenueScope = store.has(source) ? "whole_store" : "attributed";
    return inputsOf(metric).every((input) => {
      if (isPeriodInput(input)) return false;
      const resolved = resolveInput(input, scope, "net", EVERY_CHOICE);
      if ("unbound" in resolved) return false;
      const read = resolved.bindings.filter((b) => bindingSources(b).includes(source));
      return read.length > 0 && read.every((b) => effortObjectOf(b) !== null);
    });
  });
}

/** Why a sourced key can't be asked for, or null when it can. */
export function sourcedKeyProblem(key: string): string | null {
  const parsed = parseSourcedKey(key);
  if (!parsed) return `${key} names no source: ask for it as <metric>@<source>`;
  const { metric, source } = parsed;
  if (isCustomMetricKey(metric)) {
    return UUID.test(source) ? null : `${key}: a custom metric's source is its connection's id`;
  }
  // A picked field's source is the provider whose connections picked it (ADR 0044).
  if (isPickedMetricKey(metric)) {
    return UUID.test(source) ? `${key}: a picked field's source is its provider` : null;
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
    ? `${metric} divides one source by another, so only a custom metric your team builds can answer it (ADR 0045)`
    : `${metric} has no source yet`;
}

/** The breakdown of a sourced key by the connection its rows came from (ADR 0042). */
export const CONNECTION_DIMENSION = "connection";

/** A source an answer read, with the brand's connections in reports of it that it read. */
export interface SourceRead {
  /** What follows `@`: a provider, or a sheet's or file's connection id. */
  key: string;
  connections: { id: string; name: string }[];
}

export interface SourcedResult extends MetricResult {
  /** Each source read, in the order the keys name them. */
  sources: SourceRead[];
}

/**
 * Answers sourced keys (ADR 0042): each source is read on its own, on the brand's connections of
 * that provider (or that one connection), so no value ever adds two. Every source's answer stops
 * at the same complete day, the earliest of theirs, so the rows line up. A source the brand has
 * no connection of in reports answers null, with an `unbound_metric` warning saying so, never 0.
 * Warnings name the sourced key. `connection` splits or filters each source by its connections:
 * grouped by it, every connection of each source read has a row, by id.
 */
export async function querySourcedMetrics(
  tx: ScopedTx,
  query: MetricQuery,
): Promise<SourcedResult> {
  for (const key of query.metrics) {
    const problem = sourcedKeyProblem(key);
    if (problem) throw new QueryError(problem);
  }
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  const filters = filtersOf(query.filter);
  const only = filters.find((f) => f.dimension === CONNECTION_DIMENSION);
  for (const id of only?.values ?? []) {
    if (id !== null && !UUID.test(id)) throw new QueryError(`${id} is not a connection id`);
  }
  const wanted = only && new Set(only.values.flatMap((v) => (v === null ? [] : v.toLowerCase())));
  const perConnection = query.groupBy === CONNECTION_DIMENSION;
  const others = filters.filter((f) => f.dimension !== CONNECTION_DIMENSION);
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider, name: connections.name })
    .from(connections)
    .where(and(eq(connections.brandId, query.brandId), eq(connections.inReports, true)))
    .orderBy(asc(connections.name), asc(connections.id));
  const generic = genericProviders();
  const store = storeSources();

  // One read per source (per connection, grouped by it), with its keys by the metric each asks.
  const bySource = new Map<string, Map<string, string>>();
  for (const key of query.metrics) {
    const { metric, source } = parseSourcedKey(key) as SourcedKey;
    bySource.set(source, (bySource.get(source) ?? new Map<string, string>()).set(metric, key));
  }
  const { revenueBasis, revenueScope: _ignored, filter: _filter, groupBy, groups, ...rest } = query;
  const sources: SourceRead[] = [];
  const reads = [...bySource].flatMap(([source, keys]) => {
    const isConnection = UUID.test(source);
    const own = accounts.filter((a) =>
      isConnection
        ? a.id.toLowerCase() === source.toLowerCase() && generic.includes(a.provider)
        : a.provider === source,
    );
    const kept = wanted ? own.filter((a) => wanted.has(a.id.toLowerCase())) : own;
    sources.push({ key: source, connections: kept.map(({ id, name }) => ({ id, name })) });
    // The source decides the revenue scope; a basis is only the store's.
    const scope: RevenueScope = isConnection || store.has(source) ? "whole_store" : "attributed";
    const read = (ids: string[], connection?: string) => ({
      source,
      keys,
      ids,
      // Missing only when the brand has none of it, not when a filter left none.
      missing: own.length === 0,
      connection,
      sub: {
        ...rest,
        metrics: [...keys.keys()],
        connectionIds: ids,
        revenueScope: scope,
        ...(revenueBasis && scope === "whole_store" ? { revenueBasis } : {}),
        ...(others.length > 0 ? { filter: others } : {}),
        ...(!perConnection && groupBy !== undefined ? { groupBy } : {}),
        ...(!perConnection && groups ? { groups } : {}),
      } satisfies MetricQuery,
    });
    const ids = kept.map((a) => a.id);
    return perConnection && ids.length > 0 ? ids.map((id) => read([id], id)) : [read(ids)];
  });

  let results = await inOrder(reads, (r) => queryMetrics(tx, r.sub));
  // The same complete day for every source, or their rows wouldn't line up.
  const through = results.reduce(
    (min, r) => (r.completeThrough < min ? r.completeThrough : min),
    query.to,
  );
  if (through >= query.from) {
    results = await inOrder(reads, (r, i) => {
      const done = results[i] as MetricResult;
      if (done.completeThrough <= through) return done;
      const periods = query.periods
        ?.filter((p) => p.from <= through)
        .map((p) => ({ from: p.from, to: p.to < through ? p.to : through }));
      return queryMetrics(tx, { ...r.sub, to: through, ...(periods ? { periods } : {}) });
    });
  }
  const shape = results.find((r) => r.completeThrough === through) ?? (results[0] as MetricResult);
  const answer = {
    currency: shape.currency,
    timeZone: shape.timeZone,
    completeThrough: through,
    sources,
    ...mergedPickedDimensions(results),
  };
  if (through < query.from) return { ...answer, rows: [], periods: [], warnings: merged() };

  // Each period's rows, one per group any source has, every key null where its source has none.
  const unconverted = new Set<string>();
  // Each period by its place, as a comparison's month-shifted days can repeat one (March 29 to 31
  // all fall back on February 28): the nth period with the same days is its own slot, so
  // compare_rows still lines up with rows one for one.
  const slots = (periods: readonly { from: string; to: string }[]) => {
    const seen = new Map<string, number>();
    return periods.map((p) => {
      const key = `${p.from}|${p.to}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return `${key}#${n}`;
    });
  };
  const byPeriod = new Map(
    slots(shape.periods).map((slot) => [slot, new Map<string, PeriodRow>()]),
  );
  results.forEach((result, i) => {
    const read = reads[i] as (typeof reads)[number];
    // Grouped by connection, a source with none has no row of its own.
    if (perConnection && read.connection === undefined) return;
    // A result's rows come period by period: a new period starts where the days change, or where
    // a group comes round again.
    const occurrence = new Map<string, number>();
    let current: string | null = null;
    let groups = new Set<string>();
    for (const row of result.rows) {
      const key = `${row.from}|${row.to}`;
      const group = JSON.stringify(row.dimensions ?? null);
      if (key !== current || groups.has(group)) {
        occurrence.set(key, (occurrence.get(key) ?? 0) + 1);
        current = key;
        groups = new Set();
      }
      groups.add(group);
      const rows = byPeriod.get(`${key}#${occurrence.get(key)}`);
      if (!rows) continue;
      const dimensions =
        read.connection === undefined
          ? row.dimensions
          : { [CONNECTION_DIMENSION]: read.connection };
      const id = JSON.stringify(dimensions ?? null);
      let out = rows.get(id);
      if (!out) {
        out = {
          from: row.from,
          to: row.to,
          ...(dimensions ? { dimensions } : {}),
          values: Object.fromEntries(query.metrics.map((k) => [k, null])),
        };
        rows.set(id, out);
      }
      for (const [metric, key] of read.keys) {
        out.values[key] = row.values[metric] ?? null;
        const ratio = row.ratios?.[metric];
        if (ratio) (out.ratios ??= {})[key] = ratio;
        if (result.unconverted?.has(cellKey(row, metric))) unconverted.add(cellKey(out, key));
      }
    }
  });
  const groupOf = (row: PeriodRow) =>
    groupBy === undefined ? null : (row.dimensions?.[groupBy] ?? null);
  const rows = [...byPeriod.values()].flatMap((rows) =>
    [...rows.values()].sort((a, b) => {
      const [x, y] = [groupOf(a), groupOf(b)];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return x.localeCompare(y);
    }),
  );
  const lookups = mergedLookups(results);
  return {
    ...answer,
    rows,
    periods: shape.periods,
    warnings: merged(),
    unconverted,
    ...(lookups.length > 0 ? { lookups } : {}),
  };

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
      if (read.missing) {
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
        else if (!read.missing) add({ ...w, metric: read.keys.get(w.metric) ?? w.metric });
      }
    });
    return out;
  }
}

/** The lookups each source's answer used, once each, with every unnamed value any had. */
/** The picked dimensions several reads used, each connection's pick once (ADR 0044). */
export function mergedPickedDimensions(results: readonly MetricResult[]): {
  pickedDimensions?: PickedDimensionUse[];
} {
  const byKey = new Map<string, PickedDimensionUse>();
  for (const r of results) {
    for (const u of r.pickedDimensions ?? []) {
      byKey.set(`${u.dimension}\u0000${u.connectionId}`, u);
    }
  }
  return byKey.size > 0 ? { pickedDimensions: [...byKey.values()] } : {};
}

export function mergedLookups(results: readonly MetricResult[]): LookupRead[] {
  const byKey = new Map<string, LookupRead>();
  for (const r of results) {
    for (const l of r.lookups ?? []) {
      const seen = byKey.get(l.key);
      const unnamed = [...new Set([...(seen?.unnamed ?? []), ...l.unnamed])];
      byKey.set(l.key, { ...l, unnamed: unnamed.sort().slice(0, MAX_UNNAMED) });
    }
  }
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The sources a bare key reads for a brand now (ADR 0042): `bareKeyReads` over the providers the
 * brand has in reports, under the revenue scope given (the whole store by default), or for a
 * custom metric each sheet or file in reports with rows for it, by connection id. More than one is
 * a total of several sources, which only a team's custom metric may make: a target on it is unmeasured
 * with `source_required`.
 */
export async function brandBareKeyReads(
  tx: ScopedTx,
  brandId: string,
  key: string,
  scope: RevenueScope = "whole_store",
): Promise<string[]> {
  if (isCustomMetricKey(key)) {
    const [fed] = await customMetricSources(tx, brandId, [key]);
    return (fed?.connections ?? []).filter((c) => c.inReports).map((c) => c.id);
  }
  const providers = new Set(
    (
      await tx
        .selectDistinct({ provider: connections.provider })
        .from(connections)
        .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
    ).map((r) => r.provider),
  );
  return bareKeyReads(key, providers, scope);
}

/**
 * The sourced keys the brand has for each bare key (ADR 0042), for the `source_required`
 * warning: a catalog metric on each of its sources the brand has a connection of in reports, and
 * a custom metric on each sheet or file in reports with rows for it. Empty for a metric with no
 * source of its own (cost per lead), which only a custom metric can answer.
 */
export async function brandSourcedKeys(
  tx: ScopedTx,
  brandId: string,
  metrics: readonly string[],
): Promise<Map<string, string[]>> {
  const providers = new Set(
    (
      await tx
        .selectDistinct({ provider: connections.provider })
        .from(connections)
        .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
    ).map((r) => r.provider),
  );
  const sourced = (metric: string, source: string) => `${metric}${SOURCE_SEPARATOR}${source}`;
  const custom = new Map(
    (await customMetricSources(tx, brandId, metrics)).map((s) => [
      s.metric,
      s.connections.filter((c) => c.inReports).map((c) => sourced(s.metric, c.id)),
    ]),
  );
  return new Map(
    metrics.map((m) => [
      m,
      custom.get(m) ??
        (metricSources(m) ?? []).filter((p) => providers.has(p)).map((p) => sourced(m, p)),
    ]),
  );
}
