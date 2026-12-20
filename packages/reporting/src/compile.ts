// How a module becomes query API requests (ADR 0019). Pure: the server calls it with the stored
// module and the view's resolved controls, and runs what it returns through `runQuery`. The browser
// never sends a query, so a viewer can change only the controls a report makes interactive, never
// make it read something it doesn't show.
import { MAX_QUERY_FILTERS, type QueryRequest } from "@backcast/core/query";
import { resolveRange, type Compare, type Controls, type ResolvedControls } from "./controls.ts";
import { autoGranularity, daysIn, type DayRange } from "./dates.ts";
import { MAP_REGION_COUNTRY, type DataModule, type Module } from "./definition.ts";

/** What the view gives every module: the brand, its today, and the report's controls. */
export interface CompileContext {
  brandId: string;
  /** Today in the brand's reporting zone, for a module's own preset range. */
  today: string;
  /** The report's controls, for the defaults a module that ignores one falls back on. */
  controls: Controls;
  /** Each control's value in this view (`resolveControls`). */
  resolved: ResolvedControls;
}

/**
 * Why a request is made: `main` is what the module draws; `totals` is a table's totals row;
 * `spark` is the trend under each KPI.
 */
/**
 * `cells` and `column_totals` are a pivot's: its rows by period, and the totals of each period.
 */
export type QueryRole = "main" | "totals" | "spark" | "cells" | "column_totals";

export interface CompiledQuery {
  role: QueryRole;
  request: QueryRequest;
}

export type CompileNote =
  /** The module's filter and a control's on the same dimension have no value in common. */
  | { code: "filter_excludes_all"; dimension: string }
  /** More dimensions filtered than one query takes; the module isn't read. */
  | { code: "too_many_filters" }
  /** A pivot by day over more than MAX_PIVOT_DAYS days; the module isn't read. */
  | { code: "too_many_columns"; days: number };

/** The most day columns a pivot shows, about a quarter; longer, it's by week or month. */
export const MAX_PIVOT_DAYS = 92;

export interface CompiledModule {
  /** The days and comparison the module reads: the report's, or its own when it ignores them. */
  range: DayRange;
  compare: Compare;
  queries: CompiledQuery[];
  notes: CompileNote[];
}

interface Filter {
  dimension: string;
  values: (string | null)[];
}

/**
 * The filters a module runs with: its own and every report filter control it follows that has
 * values. Two on one dimension keep the values both allow. Empty control values filter nothing.
 */
export function moduleFilters(
  module: DataModule,
  resolved: ResolvedControls,
): { filters: Filter[]; note: CompileNote | null } {
  const ignored = new Set(module.ignore_controls ?? []);
  const byDimension = new Map<string, (string | null)[]>();
  const add = (dimension: string, values: readonly (string | null)[]) => {
    const had = byDimension.get(dimension);
    if (!had) {
      byDimension.set(dimension, [...values]);
      return;
    }
    const allowed = new Set(values);
    byDimension.set(
      dimension,
      had.filter((v) => allowed.has(v)),
    );
  };
  for (const f of module.filters ?? []) add(f.dimension, f.values);
  // A map by region draws US states, so it reads only the United States.
  if (module.type === "chart" && module.chart === "map" && module.breakdown === "geo.region") {
    add("geo.country", [MAP_REGION_COUNTRY]);
  }
  for (const f of resolved.filters) {
    if (!ignored.has(f.id) && f.values.length > 0) add(f.dimension, f.values);
  }
  const filters = [...byDimension].map(([dimension, values]) => ({ dimension, values }));
  const empty = filters.find((f) => f.values.length === 0);
  if (empty) {
    return { filters: [], note: { code: "filter_excludes_all", dimension: empty.dimension } };
  }
  if (filters.length > MAX_QUERY_FILTERS) {
    return { filters: [], note: { code: "too_many_filters" } };
  }
  return { filters, note: null };
}

/** The days a module reads: the report's date range, or its own if it ignores the report's. */
function moduleRange(module: DataModule, ctx: CompileContext): DayRange {
  const { range } = ctx.resolved;
  if (!module.ignore_controls?.includes(range.id)) return range.days;
  const fallback = ctx.controls.find((c) => c.type === "date_range")?.default ?? "last_month";
  return resolveRange(module.range ?? fallback, ctx.today);
}

/** The comparison a module draws: the report's, or its own (none, unset) if it ignores it. */
function moduleCompare(module: DataModule, ctx: CompileContext): Compare {
  const { compare } = ctx.resolved;
  if (!module.ignore_controls?.includes(compare.id)) return compare.value;
  return module.compare ?? "none";
}

/** Past this many days a KPI's trend line is by week, so it stays readable. */
const SPARK_DAILY_DAYS = 92;

export function compileModule(module: Module, ctx: CompileContext): CompiledModule {
  if (module.type === "text" || module.type === "targets" || module.type === "column") {
    return {
      range: ctx.resolved.range.days,
      compare: ctx.resolved.compare.value,
      queries: [],
      notes: [],
    };
  }
  const range = moduleRange(module, ctx);
  // A pivot's columns are the days side by side: it's never compared.
  const pivot = module.type === "table" && module.columns !== undefined;
  const compare = pivot ? "none" : moduleCompare(module, ctx);
  const { filters, note } = moduleFilters(module, ctx.resolved);
  if (note) return { range, compare, queries: [], notes: [note] };
  if (pivot && module.columns?.period === "day" && daysIn(range) > MAX_PIVOT_DAYS) {
    return {
      range,
      compare,
      queries: [],
      notes: [{ code: "too_many_columns", days: daysIn(range) }],
    };
  }

  const [only] = filters;
  const filter = filters.length > 1 ? { filter: filters } : only ? { filter: only } : {};
  const request = (
    granularity: QueryRequest["granularity"],
    extra: Partial<QueryRequest> = {},
  ): QueryRequest => ({
    brand_id: ctx.brandId,
    metrics: [...module.metrics],
    from: range.from,
    to: range.to,
    granularity,
    ...(module.revenue_scope ? { revenue_scope: module.revenue_scope } : {}),
    ...(module.revenue_basis ? { revenue_basis: module.revenue_basis } : {}),
    ...filter,
    ...extra,
  });
  const compared = compare === "none" ? {} : { compare };

  return { range, compare, queries: queriesFor(module, range, request, compared), notes: [] };
}

function queriesFor(
  module: DataModule,
  range: DayRange,
  request: (g: QueryRequest["granularity"], extra?: Partial<QueryRequest>) => QueryRequest,
  compared: Partial<QueryRequest>,
): CompiledQuery[] {
  switch (module.type) {
    case "kpis":
    case "scorecard": {
      const queries: CompiledQuery[] = [
        {
          role: "main",
          request: request("total", { ...compared, ...(module.targets ? { targets: true } : {}) }),
        },
      ];
      if (module.spark) {
        const g = daysIn(range) > SPARK_DAILY_DAYS ? "week" : "day";
        queries.push({ role: "spark", request: request(g) });
      }
      return queries;
    }
    case "chart": {
      if (module.breakdown) {
        return [
          { role: "main", request: request("total", { ...compared, group_by: module.breakdown }) },
        ];
      }
      if (module.chart === "funnel") return [{ role: "main", request: request("total", compared) }];
      const g = module.granularity ?? "auto";
      // A chart over time shows the flags of what it charts (ADR 0053) under its axis.
      return [
        {
          role: "main",
          request: request(g === "auto" ? autoGranularity(range) : g, { ...compared, flags: true }),
        },
      ];
    }
    case "table": {
      if (module.columns && "breakdown" in module.rows) {
        // Rows from their own totals, so they sort, cut and total as any table by a breakdown.
        const by = { group_by: module.rows.breakdown };
        const queries: CompiledQuery[] = [
          { role: "main", request: request("total", by) },
          { role: "cells", request: request(module.columns.period, by) },
        ];
        if (module.totals) {
          queries.push(
            { role: "totals", request: request("total") },
            { role: "column_totals", request: request(module.columns.period) },
          );
        }
        return queries;
      }
      const main =
        "breakdown" in module.rows
          ? request("total", { ...compared, group_by: module.rows.breakdown })
          : request(module.rows.period, compared);
      const queries: CompiledQuery[] = [{ role: "main", request: main }];
      if (module.totals) queries.push({ role: "totals", request: request("total", compared) });
      return queries;
    }
  }
}

/**
 * A key equal for two requests that ask the same thing, whatever order their keys were written in,
 * so a render runs each distinct request once.
 */
export function requestKey(request: QueryRequest): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => [k, sorted(v)]),
      );
    }
    return value;
  };
  return JSON.stringify(sorted(request));
}
