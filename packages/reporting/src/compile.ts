// How a module becomes query API requests (ADR 0019). Pure: the server calls it with the stored
// module and the view's controls, and runs what it returns through `runQuery`. The browser never
// sends a query, so a viewer can narrow a report but never make it read something it doesn't show.
import type { QueryRequest } from "@backcast/core/query";
import { autoGranularity, daysIn, type DayRange } from "./dates.ts";
import type { Compare, DataModule, Module, ModuleFilter } from "./definition.ts";

/** What the view adds to every module: the brand, the days, the comparison and the filter pick. */
export interface CompileContext {
  brandId: string;
  range: DayRange;
  compare: Compare;
  /** The report's filter control and what the viewer picked in it, if anything. */
  pick?: { dimension: string; values: readonly (string | null)[] } | null;
}

/**
 * Why a request is made: `main` is what the module draws; `totals` is a table's totals row;
 * `spark` is the trend under each KPI.
 */
export type QueryRole = "main" | "totals" | "spark";

export interface CompiledQuery {
  role: QueryRole;
  request: QueryRequest;
}

export type CompileNote =
  /** The module has its own filter on another dimension, so the report's control doesn't reach it. */
  | { code: "not_filtered_by_control"; dimension: string }
  /** The module's filter and the control's pick have no value in common: nothing can match. */
  | { code: "filter_excludes_all"; dimension: string };

export interface CompiledModule {
  queries: CompiledQuery[];
  notes: CompileNote[];
}

/** The filter a module runs with: its own, the control's pick, or the values both allow. */
export function effectiveFilter(
  own: ModuleFilter | undefined,
  pick: CompileContext["pick"],
): { filter: ModuleFilter | undefined; note: CompileNote | null } {
  const picked = pick && pick.values.length > 0 ? pick : null;
  if (!picked) return { filter: own, note: null };
  if (!own)
    return { filter: { dimension: picked.dimension, values: [...picked.values] }, note: null };
  if (own.dimension !== picked.dimension) {
    return { filter: own, note: { code: "not_filtered_by_control", dimension: picked.dimension } };
  }
  const allowed = new Set(picked.values);
  const values = own.values.filter((v) => allowed.has(v));
  if (values.length === 0) {
    return { filter: undefined, note: { code: "filter_excludes_all", dimension: own.dimension } };
  }
  return { filter: { dimension: own.dimension, values }, note: null };
}

/** Past this many days a KPI's trend line is by week, so it stays readable. */
const SPARK_DAILY_DAYS = 92;

export function compileModule(module: Module, ctx: CompileContext): CompiledModule {
  if (module.type === "text" || module.type === "targets") return { queries: [], notes: [] };
  const { filter, note } = effectiveFilter(module.filter, ctx.pick);
  const notes = note ? [note] : [];
  if (note?.code === "filter_excludes_all") return { queries: [], notes };

  const compare = module.compare === "none" || ctx.compare === "none" ? undefined : ctx.compare;
  const request = (
    granularity: QueryRequest["granularity"],
    extra: Partial<QueryRequest> = {},
  ): QueryRequest => ({
    brand_id: ctx.brandId,
    metrics: [...module.metrics],
    from: ctx.range.from,
    to: ctx.range.to,
    granularity,
    ...(module.revenue_scope ? { revenue_scope: module.revenue_scope } : {}),
    ...(module.revenue_basis ? { revenue_basis: module.revenue_basis } : {}),
    ...(filter ? { filter: { dimension: filter.dimension, values: [...filter.values] } } : {}),
    ...extra,
  });
  const compared = compare ? { compare } : {};

  return { queries: queriesFor(module, ctx, request, compared), notes };
}

function queriesFor(
  module: DataModule,
  ctx: CompileContext,
  request: (g: QueryRequest["granularity"], extra?: Partial<QueryRequest>) => QueryRequest,
  compared: Partial<QueryRequest>,
): CompiledQuery[] {
  switch (module.type) {
    case "kpis": {
      const queries: CompiledQuery[] = [
        {
          role: "main",
          request: request("total", { ...compared, ...(module.targets ? { targets: true } : {}) }),
        },
      ];
      if (module.spark) {
        const g = daysIn(ctx.range) > SPARK_DAILY_DAYS ? "week" : "day";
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
      const g = module.granularity ?? "auto";
      return [
        {
          role: "main",
          request: request(g === "auto" ? autoGranularity(ctx.range) : g, compared),
        },
      ];
    }
    case "table": {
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
