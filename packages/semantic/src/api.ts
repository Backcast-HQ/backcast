/**
 * The query API's request in, its response out (ADR 0009): the one function `POST /v1/query`, MCP
 * and the app's own pages call, so they can't disagree. Runs inside withWorkspace.
 */
import {
  isCustomMetricQueryKey,
  type QueryCustomMetric,
  type QueryRequest,
  type QueryResponse,
  type QueryRow,
  type QuerySource,
  type QueryWarning as WireWarning,
} from "@backcast/core";
import type { ScopedTx } from "@backcast/db";
import { getMetric, isCustomMetricKey, isPickedMetricKey } from "./catalog.ts";
import { customMetricSources } from "./custom.ts";
import { queryCustomMetrics, type CustomMetricResult } from "./custom-metrics.ts";
import {
  cellKey,
  QueryError,
  UUID,
  type MetricQuery,
  type MetricResult,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";
import {
  brandSourcedKeys,
  isSourcedKey,
  parseSourcedKey,
  querySourcedMetrics,
  type SourceRead,
} from "./sources.ts";
import { pickedDimensionInfo, pickedMetricInfo } from "./picked.ts";
import { queryFlags } from "./flags.ts";
import { queryTargets, type TargetReader } from "./targets.ts";

export type Compare = NonNullable<QueryRequest["compare"]>;

/**
 * Shifts the reported periods to the ones they're compared with, row for row, so
 * `compare_rows[i]` is the comparison for `rows[i]` (ADR 0009, amended 2026-12-10).
 *
 * When what's reported is whole calendar months (from the 1st to a month's last day):
 * - `previous_period`: the same number of whole months just before, so October is compared with
 *   September and the first quarter with the last quarter of the year before;
 * - `previous_year`: the same calendar months a year earlier, so February is all of February.
 * Each row moves back by that many months, to the same day where the month has it and the month's
 * last day where it doesn't. A row that ends on a month's last day ends on the compared month's
 * last day, so the rows cover the compared months whole whatever the granularity: April by day
 * ends with March 30 to 31, and March by day compares March 29 to 31 each with February 28.
 *
 * Otherwise:
 * - `previous_period`: every period moved back by the number of days reported, so the compared
 *   days end the day before `from` and cover as many days;
 * - `previous_year`: the same dates a year earlier. February 29 becomes February 28.
 */
export function comparePeriods(
  reported: readonly { from: string; to: string }[],
  compare: Compare,
): { from: string; to: string }[] {
  const first = reported[0];
  const last = reported.at(-1);
  if (!first || !last) return [];
  if (wholeMonths(first.from, last.to)) {
    const months = compare === "previous_year" ? 12 : monthsCovered(first.from, last.to);
    return reported.map((p) => ({
      from: minusMonths(p.from, months),
      to: p.to === monthEnd(p.to) ? monthEnd(minusMonths(p.to, months)) : minusMonths(p.to, months),
    }));
  }
  const days = daysBetween(first.from, last.to) + 1;
  const shift = (day: string) =>
    compare === "previous_year" ? minusYear(day) : addDays(day, -days);
  return reported.map((p) => ({ from: shift(p.from), to: shift(p.to) }));
}

/** The API's response; with `parts`, each row's ratio parts and what had no FX rate beside it. */
export type RunResponse = Omit<QueryResponse, "rows" | "compare_rows"> & {
  rows: RunRow[];
  compare_rows?: RunRow[] | undefined;
};
export type RunRow = QueryRow &
  Pick<PeriodRow, "ratios"> & {
    /** The sourced keys whose value is null for want of an FX rate, not of data. */
    unconverted?: string[];
  };

const told = (result: MetricResult): RunRow[] =>
  result.rows.map((row) => ({
    ...row,
    unconverted: Object.keys(row.values).filter((k) => result.unconverted?.has(cellKey(row, k))),
  }));

export async function runQuery(
  tx: ScopedTx,
  request: QueryRequest,
  opts: {
    now?: Date;
    /**
     * Who is reading, for `targets` and `flags`: `internal` sees every target and note, `shared`
     * only shared ones. Default: shared, so a caller that forgets can't leak an internal one.
     */
    reader?: TargetReader;
    /**
     * A platform's name from its connector, for `meta.sources` (ADR 0042), by provider. Without
     * one, or for a provider it doesn't know, the provider's key.
     */
    sourceName?: (provider: string) => string | undefined;
    /** Answers amounts in this currency instead of the brand's own (ADR 0062). */
    currency?: string;
    /** Gives each row its ratios' parts, in `ratios`, and `unconverted` (ADR 0062). */
    parts?: boolean;
  } = {},
): Promise<RunResponse> {
  // Picked fields (ADR 0044) are asked for with their source. Checked first, so a picked field
  // without its source is told so in its own words.
  const picked = request.metrics.filter((key) =>
    isPickedMetricKey(parseSourcedKey(key)?.metric ?? key),
  );
  if (picked.length > 0) {
    const bare = picked.find((key) => !isSourcedKey(key));
    if (bare) throw new QueryError(`${bare} names no source: ask for it as ${bare}@<source>`);
  }
  // Backcast never adds sources together on its own (ADR 0042): every key names its one source, or
  // is a team's custom metric (ADR 0045), which reads sourced keys. A bare key is refused,
  // naming the sourced keys the brand has for it.
  const bare = request.metrics.filter((k) => !isSourcedKey(k) && !isCustomMetricQueryKey(k));
  if (bare.length > 0) {
    if (!UUID.test(request.brand_id)) {
      throw new QueryError(`${request.brand_id} is not a brand id`);
    }
    const unknown = bare.find((k) => !isCustomMetricKey(k) && getMetric(k) === undefined);
    if (unknown !== undefined) throw new QueryError(`unknown metric ${unknown}`);
    const sources = Object.fromEntries(await brandSourcedKeys(tx, request.brand_id, bare));
    const words = bare.map((k) =>
      (sources[k] ?? []).length > 0
        ? `${k} as ${(sources[k] ?? []).join(" or ")}`
        : `${k} only as a custom metric your team builds (it has no source of its own here)`,
    );
    throw new QueryError(
      `Every metric names its one source (<metric>@<source>) or is a custom metric: ask for ${words.join("; ")}.`,
      "source_required",
      sources,
    );
  }
  // Custom metrics (ADR 0044) read sourced keys, so they count as sourced.
  const own = request.metrics.filter(isCustomMetricQueryKey);
  const queryMetrics: (
    tx: ScopedTx,
    q: MetricQuery,
  ) => Promise<
    MetricResult & {
      sources?: SourceRead[];
      customMetrics?: CustomMetricResult["customMetrics"];
    }
  > = own.length > 0 ? queryCustomMetrics : querySourcedMetrics;
  const base = {
    brandId: request.brand_id,
    metrics: request.metrics,
    granularity: request.granularity,
    ...(request.revenue_scope ? { revenueScope: request.revenue_scope } : {}),
    ...(request.revenue_basis ? { revenueBasis: request.revenue_basis } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.currency ? { currency: opts.currency } : {}),
    ...(opts.parts ? { parts: true } : {}),
    ...(request.group_by ? { groupBy: request.group_by } : {}),
    ...(request.filter ? { filter: request.filter } : {}),
  };
  const main = await queryMetrics(tx, { ...base, from: request.from, to: request.to });
  const rowsOf = (result: MetricResult) => (opts.parts ? told(result) : result.rows);
  const response: RunResponse = {
    rows: rowsOf(main),
    meta: {
      currency: main.currency,
      time_zone: main.timeZone,
      complete_through: main.completeThrough,
      warnings: [],
    },
  };
  if (request.compare) {
    const shifted = comparePeriods(main.periods, request.compare);
    const first = shifted[0];
    const last = shifted.at(-1);
    // Nothing in range has finished, so there's nothing to compare it with.
    response.compare_rows = [];
    if (first && last) {
      const range = { from: first.from, to: last.to };
      let compared = await queryMetrics(tx, { ...base, ...range, periods: shifted });
      if (request.group_by) {
        // Both sides answer every group either has, so compare_rows[i] still matches rows[i]. A
        // side is asked again for the groups it lacked, so they get 0 on days their source
        // reported, as they would in their own range, not null.
        const key = request.group_by;
        const groups = groupsOf([...main.rows, ...compared.rows], key);
        const lacks = (rows: readonly PeriodRow[]) => groupsOf(rows, key).length < groups.length;
        if (lacks(main.rows)) {
          const again = await queryMetrics(tx, {
            ...base,
            from: request.from,
            to: request.to,
            // The same periods as the first answer, even if a day completed in between.
            periods: main.periods,
            groups,
          });
          response.rows = rowsOf(again);
        }
        if (lacks(compared.rows)) {
          compared = await queryMetrics(tx, { ...base, ...range, periods: shifted, groups });
        }
      }
      response.compare_rows = rowsOf(compared);
      response.meta.compare_range = range;
      response.meta.compare_warnings = dedupe(compared.warnings.map(toWire));
    }
  }
  response.meta.warnings = dedupe(main.warnings.map(toWire));
  if (main.customMetrics) response.meta.metrics = main.customMetrics.map(wireCustomMetric);
  if (main.lookups) {
    response.meta.lookups = main.lookups.map((l) => ({
      key: l.key,
      label: l.label,
      source: l.source,
      dimension: l.dimension,
      fallback: l.fallback,
      entries: l.entries,
      updated_at: l.updatedAt.toISOString(),
      unnamed: l.unnamed,
    }));
  }
  if (main.sources) {
    response.meta.sources = main.sources.map((s) => wireSource(s, opts.sourceName));
  }
  // A sourced custom key reads its one connection, listed as the bare key's would be.
  const custom = request.metrics.flatMap((key) => {
    if (isCustomMetricKey(key)) return [{ key, metric: key, connection: null as string | null }];
    const parsed = parseSourcedKey(key);
    return parsed && isCustomMetricKey(parsed.metric)
      ? [{ key, metric: parsed.metric, connection: parsed.source.toLowerCase() }]
      : [];
  });
  if (custom.length > 0) {
    // What the answer reads: connections in reports only.
    const metrics = [...new Set(custom.map((c) => c.metric))];
    const fed = new Map(
      (await customMetricSources(tx, request.brand_id, metrics)).map((s) => [
        s.metric,
        s.connections,
      ]),
    );
    response.meta.custom_metrics = custom.map(({ key, metric, connection }) => ({
      metric: key,
      connections: (fed.get(metric) ?? [])
        .filter((c) => c.inReports && (connection === null || c.id === connection))
        .map(({ id, name, header }) => ({ id, name, header })),
    }));
  }
  if (picked.length > 0) {
    // What each picked field is, on each connection that picked it, and any the platform dropped.
    const info = await pickedMetricInfo(tx, request.brand_id, picked);
    response.meta.picked_fields = info.map((p) => ({
      metric: p.metric,
      field: p.field,
      label: p.label,
      type: p.type,
      unit: p.unit,
      aggregation: p.aggregation,
      status: p.status as "backfilling" | "live" | "paused" | "missing",
      cadence_hours: p.cadenceHours,
      missing_since: p.missingSince?.toISOString() ?? null,
      connection: p.connection,
    }));
    for (const p of info) {
      if (!p.missingSince) continue;
      response.meta.warnings.push({
        code: "picked_field_missing",
        metric: p.metric,
        field: p.field,
        connection: p.connection,
        missing_since: p.missingSince.toISOString(),
      });
    }
  }
  if (main.pickedDimensions) {
    // Each picked dimension the answer used, from the pick each connection read it from.
    const info = await pickedDimensionInfo(tx, main.pickedDimensions);
    response.meta.picked_dimensions = info.map((p) => ({
      dimension: p.dimension,
      field: p.field,
      label: p.label,
      combined_with: p.combinedWith,
      status: p.status as "backfilling" | "live" | "paused" | "missing",
      cadence_hours: p.cadenceHours,
      missing_since: p.missingSince?.toISOString() ?? null,
      connection: p.connection,
    }));
  }
  if (request.targets) {
    response.targets = await queryTargets(tx, {
      brandId: request.brand_id,
      metrics: request.metrics,
      from: request.from,
      to: request.to,
      reader: opts.reader ?? "shared",
      ...(request.revenue_scope ? { revenueScope: request.revenue_scope } : {}),
      ...(request.revenue_basis ? { revenueBasis: request.revenue_basis } : {}),
    });
  }
  if (request.flags) {
    // A flag belongs to its source (ADR 0042): the sources the metrics read, as their keys name
    // them, and those a custom metric reads.
    const sources = new Set<string>();
    for (const key of request.metrics) {
      const parsed = parseSourcedKey(key);
      if (parsed) sources.add(parsed.source);
    }
    for (const m of main.customMetrics ?? []) for (const s of m.sources) sources.add(s);
    const filters = request.filter
      ? Array.isArray(request.filter)
        ? request.filter
        : [request.filter]
      : [];
    const { flags, truncated, unread } = await queryFlags(tx, {
      brandId: request.brand_id,
      from: request.from,
      to: request.to,
      kinds: request.flags === true ? true : request.flags,
      sources: [...sources],
      platforms: filters.find((f) => f.dimension === "platform")?.values,
      connectionIds: filters.find((f) => f.dimension === "connection")?.values,
      reader: opts.reader ?? "shared",
      completeThrough: main.completeThrough,
    });
    response.flags = flags;
    if (truncated) response.meta.warnings.push({ code: "flags_truncated", kept: flags.length });
    for (const u of unread) {
      response.meta.warnings.push({
        code: "change_log_unavailable",
        connection_id: u.connectionId,
        provider: u.provider,
        fallback: u.fallback,
      });
    }
  }
  return response;
}

/** The groups the rows hold, in the query's order: by value, "(not set)" last. */
function groupsOf(rows: readonly PeriodRow[], key: string): (string | null)[] {
  const values = new Set(rows.map((r) => r.dimensions?.[key] ?? null));
  return [...values].sort((a, b) =>
    a === null || b === null ? (a === b ? 0 : a === null ? 1 : -1) : a.localeCompare(b),
  );
}

/** A custom metric as `meta.metrics` describes it (ADR 0044): it names no person. */
function wireCustomMetric(metric: CustomMetricResult["customMetrics"][number]): QueryCustomMetric {
  return {
    key: metric.queryKey,
    id: metric.id,
    label: metric.label,
    unit: metric.unit,
    direction: metric.direction,
    source: metric.source,
    sources: metric.sources,
    definition: metric.definition,
    archived_at: metric.archivedAt?.toISOString() ?? null,
    created_at: metric.createdAt.toISOString(),
    updated_at: metric.updatedAt.toISOString(),
  };
}

/** A source as `meta.sources` gives it: a platform by its connector's name, a sheet by its own. */
function wireSource(
  source: SourceRead,
  name: ((provider: string) => string | undefined) | undefined,
): QuerySource {
  const own = source.connections.find((c) => c.id.toLowerCase() === source.key.toLowerCase());
  return {
    key: source.key,
    name: own?.name ?? name?.(source.key) ?? source.key,
    connections: source.connections,
  };
}

function dedupe(warnings: WireWarning[]): WireWarning[] {
  const seen = new Set<string>();
  return warnings.filter((w) => {
    const key = JSON.stringify(w);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toWire(w: QueryWarning): WireWarning {
  switch (w.code) {
    case "sync_behind":
      return {
        code: w.code,
        connection_id: w.connectionId,
        stream: w.stream,
        complete_through: w.completeThrough,
      };
    case "data_retention":
      return { code: w.code, months: w.months, removed_before: w.removedBefore };
    default:
      return w;
  }
}

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => toDay(toMs(day) + n * DAY_MS);
const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS);
/** The last day of the day's month. */
function monthEnd(day: string): string {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return toDay(Date.UTC(y, m, 0));
}
/** From the 1st of a month to the last day of a month. */
function wholeMonths(from: string, to: string): boolean {
  return from.endsWith("-01") && monthEnd(to) === to && from <= to;
}
/** How many calendar months from `from`'s to `to`'s, both counted. */
function monthsCovered(from: string, to: string): number {
  const months = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  return months(to) - months(from) + 1;
}
/** The same day `n` months earlier, or that month's last day when it's shorter. */
function minusMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 - n + 1, 0)).getUTCDate();
  return toDay(Date.UTC(y, m - 1 - n, Math.min(d, lastDay)));
}
function minusYear(day: string): string {
  const shifted = `${String(Number(day.slice(0, 4)) - 1).padStart(4, "0")}${day.slice(4)}`;
  // February 29 in a year without one.
  return toDay(toMs(shifted)).slice(5) === shifted.slice(5)
    ? shifted
    : shifted.replace(/29$/, "28");
}
