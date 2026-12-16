// The report definition (ADR 0019): versioned JSON, checked by these schemas in the browser as it's
// edited and on the server before it's saved. Each module type is its own schema, so a setting can
// only be stored on a module that uses it. Nothing here touches a database.
import {
  BlendMetricKey,
  CustomMetricQueryKey,
  DimensionKey,
  MAX_FILTER_VALUE_LENGTH,
  MAX_QUERY_FILTERS,
  MetricKey,
  QUERY_REVENUE_BASES,
  QUERY_REVENUE_SCOPES,
} from "@backcast/core/query";
import { z } from "zod";
import {
  COMPARES,
  ControlId,
  Controls,
  MAX_CONTROLS,
  MAX_FILTER_VALUES,
  ReportRange,
} from "./controls.ts";

/** The format's version. A later one ships with an upgrade from this one (`readDefinition`). */
export const DEFINITION_VERSION = 1;

export const MAX_TABS = 12;
export const MAX_MODULES_PER_TAB = 40;
export const MAX_TITLE = 120;
/** A module's subtitle: one muted line under its title, such as where its numbers come from. */
export const MAX_SUBTITLE = 160;
export const MAX_TEXT = 5_000;

/** Unique in its report; the builder mints it. Lowercase, so it reads well in a URL. */
export const ModuleId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, numbers and hyphens, up to 40");
export const TabId = ModuleId;

const Title = z.string().trim().min(1, "can't be empty").max(MAX_TITLE);

/** Of the row on a wide screen, on a 12-column grid: full 12, two thirds 8, half 6, third 4, quarter 3, sixth 2. */
export const WIDTHS = ["full", "two_thirds", "half", "third", "quarter", "sixth"] as const;
export type Width = (typeof WIDTHS)[number];

/** Rows a module spans on a wide screen, so others can sit beside it. Default: 1. */
export const HEIGHTS = [1, 2, 3, 4] as const;
export type Height = (typeof HEIGHTS)[number];

export const DIRECTIONS = ["up", "down", "neutral"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/**
 * How a chart draws: over time as a line, bars or an area, or as a combo of bars and lines on up
 * to two axes; by a breakdown as bars (up to four metrics, side by side or stacked, across or
 * upright), a donut or a pie; by a place as a map; or its metrics as the steps of a funnel, each a
 * total for the days.
 */
export const CHART_KINDS = [
  "line",
  "bar",
  "area",
  "combo",
  "donut",
  "pie",
  "map",
  "funnel",
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
/** The kinds a chart over time can be. */
export const OVER_TIME_KINDS = ["line", "bar", "area"] as const;
/**
 * What a map can be drawn by (ADR 0031): the world by country, or US states by region. A map by
 * region reads only the United States, since the map has no other country's regions.
 */
export const MAP_BREAKDOWNS = ["geo.country", "geo.region"] as const;
export type MapBreakdown = (typeof MAP_BREAKDOWNS)[number];
export function isMapBreakdown(key: string | undefined): key is MapBreakdown {
  return key === "geo.country" || key === "geo.region";
}
/** The country a map by region draws. */
export const MAP_REGION_COUNTRY = "US";
/** The most slices a donut or pie draws before the rest are one "Other" slice. */
export const MAX_DONUT_SLICES = 6;

export const GRANULARITIES = ["auto", "day", "week", "month"] as const;
export type ModuleGranularity = (typeof GRANULARITIES)[number];
export const PERIODS = ["day", "week", "month"] as const;
export type Period = (typeof PERIODS)[number];

/** Rows whose dimension holds one of these values (null: "(not set)"), as the query API. */
export const ModuleFilter = z
  .object({
    dimension: DimensionKey,
    values: z
      .array(z.string().max(MAX_FILTER_VALUE_LENGTH).nullable())
      .min(1)
      .max(MAX_FILTER_VALUES),
  })
  .strict();
export type ModuleFilter = z.infer<typeof ModuleFilter>;

/**
 * A metric a module reads: a catalog or custom key, bare or with its one source
 * (`spend@meta-ads`), a team's blend (`blend.total_ad_spend`, ADR 0042), or a team's custom metric
 * (`metric.purchases@ga4`, ADR 0044).
 */
export const ReportMetricKey = z
  .string()
  .refine(
    (k) =>
      MetricKey.safeParse(k).success ||
      BlendMetricKey.safeParse(k).success ||
      CustomMetricQueryKey.safeParse(k).success,
    "a metric key",
  );

/**
 * Whether a key names its source, as a sourced key, a blend (ADR 0042) or a team's custom metric
 * does: one across sources (`metric.<key>`, ADR 0045) reads sourced keys too.
 */
export const namesSource = (key: string): boolean =>
  key.includes("@") ||
  BlendMetricKey.safeParse(key).success ||
  CustomMetricQueryKey.safeParse(key).success;

const metricList = (min: number, max: number) =>
  z
    .array(ReportMetricKey)
    .min(min, min === 1 ? "pick a metric" : `pick at least ${min} metrics`)
    .max(max, `at most ${max} metrics`)
    .refine((m) => new Set(m).size === m.length, "each metric once")
    // One query reads a module's metrics, and it takes every key with its source or none so.
    .refine(
      (m) => m.every(namesSource) || !m.some(namesSource),
      "pick every metric with its source, or none so",
    );

/** Settings every module has. */
const base = {
  id: ModuleId,
  title: Title.optional(),
  subtitle: z.string().trim().min(1, "can't be empty").max(MAX_SUBTITLE).optional(),
  /** Of the row on wide screens; below 640 px every module is full width. Default: full. */
  width: z.enum(WIDTHS).optional(),
  /** Rows of the grid it spans on wide screens; below 640 px it's as tall as it needs. Default: 1. */
  height: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  /**
   * The column module on its tab it stacks inside, on that column's own twelve columns. Its width
   * is of the column's, and the modules beside the column lay out on their own.
   */
  column: ModuleId.optional(),
};

/**
 * A blend offered in place of a metric that added several sources (ADR 0042, Migration): the
 * blend's key (without `blend.`), the old metric, the keys shown in its place until the team
 * decides, and the module it was in (`module`), so one that was split puts the blend in once.
 */
export const OfferedBlend = z
  .object({
    blend: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, "a blend's key"),
    metric: MetricKey,
    parts: z.array(ReportMetricKey).max(40),
    module: z.string().min(1).max(40),
  })
  .strict();
export type OfferedBlend = z.infer<typeof OfferedBlend>;

/** Settings every module that reads metrics has. */
const data = {
  ...base,
  /** Fixed filters of the module's own, each on its own dimension, applied with the report's. */
  filters: z
    .array(ModuleFilter)
    .min(1)
    .max(MAX_QUERY_FILTERS)
    .refine(
      (f) => new Set(f.map((x) => x.dimension)).size === f.length,
      "filter each dimension once",
    )
    .optional(),
  /** Report controls this module doesn't follow, by id. */
  ignore_controls: z
    .array(ControlId)
    .max(MAX_CONTROLS)
    .refine((ids) => new Set(ids).size === ids.length, "each control once")
    .optional(),
  /** The module's own fixed range: only when it ignores the report's date range control. */
  range: ReportRange.optional(),
  /** The module's own fixed comparison: only when it ignores the report's comparison control. */
  compare: z.enum(COMPARES).optional(),
  revenue_scope: z.enum(QUERY_REVENUE_SCOPES).optional(),
  revenue_basis: z.enum(QUERY_REVENUE_BASES).optional(),
  /** Per metric: which way is good news, overriding the catalog's default. */
  directions: z.record(ReportMetricKey, z.enum(DIRECTIONS)).optional(),
  /**
   * Set by the move to sources (ADR 0042, Migration): a metric that added several sources together,
   * now shown as its parts side by side until the team decides on the blend Backcast offered in
   * its place. Accepting puts the blend where the metric was; declining keeps the parts.
   */
  offered_blends: z.array(OfferedBlend).min(1).max(12).optional(),
};

/** Directions name only metrics the module shows. */
const directionsShown = (m: {
  metrics: string[];
  directions?: Record<string, Direction> | undefined;
}) => Object.keys(m.directions ?? {}).every((k) => m.metrics.includes(k));
const directionsMessage = {
  message: "a direction is set for a metric the module doesn't show",
  path: ["directions"],
};

export const KpisModule = z
  .object({
    ...data,
    type: z.literal("kpis"),
    metrics: metricList(1, 8),
    /** Each metric's progress against its target in range, when the brand has one. */
    targets: z.boolean().optional(),
    /** A small trend line under each number. */
    spark: z.boolean().optional(),
  })
  .strict()
  .refine(directionsShown, directionsMessage);

export const ChartModule = z
  .object({
    ...data,
    type: z.literal("chart"),
    chart: z.enum(CHART_KINDS),
    metrics: metricList(1, 4),
    /** Over time. Ignored with a breakdown, which has one bar per value. */
    granularity: z.enum(GRANULARITIES).optional(),
    /** A built-in or custom dimension: a bar (or slice) per value. */
    breakdown: DimensionKey.optional(),
    /** With a breakdown: the largest this many values; the rest are one "Other" bar. */
    limit: z.number().int().min(1).max(50).optional(),
    /**
     * A combo's metrics drawn as lines; the rest are bars. Default: the last metric. Metrics in
     * one unit share an axis; a second unit gets the right axis (ADR 0019).
     */
    lines: metricList(1, 3).optional(),
    /** Bars by a breakdown, two metrics or more in one unit: stacked into one bar per value. */
    stacked: z.boolean().optional(),
    /** Bars by a breakdown: upright columns instead of bars across. */
    vertical: z.boolean().optional(),
  })
  .strict()
  .refine(directionsShown, directionsMessage)
  .refine((m) => m.chart !== "combo" || m.metrics.length >= 2, {
    message: "a combo chart has at least two metrics",
    path: ["metrics"],
  })
  .refine((m) => m.lines === undefined || m.chart === "combo", {
    message: "lines are for a combo chart",
    path: ["lines"],
  })
  .refine((m) => (m.lines ?? []).every((k) => m.metrics.includes(k)), {
    message: "a line is a metric the chart shows",
    path: ["lines"],
  })
  .refine((m) => m.lines === undefined || m.lines.length < m.metrics.length, {
    message: "a combo chart keeps at least one metric as bars",
    path: ["lines"],
  })
  .refine((m) => !m.breakdown || m.chart === "bar" || m.metrics.length === 1, {
    message: "a donut, pie or map shows one metric",
    path: ["metrics"],
  })
  .refine(
    (m) =>
      !m.breakdown ||
      m.chart === "bar" ||
      m.chart === "donut" ||
      m.chart === "pie" ||
      m.chart === "map",
    { message: "a chart by a breakdown is bars, a donut, a pie or a map", path: ["chart"] },
  )
  .refine((m) => m.chart !== "map" || isMapBreakdown(m.breakdown), {
    message: "a map is by country or by state or region",
    path: ["chart"],
  })
  .refine((m) => m.chart !== "map" || m.limit === undefined, {
    message: "a map shows every place, with no limit",
    path: ["limit"],
  })
  .refine((m) => (m.chart !== "donut" && m.chart !== "pie") || m.breakdown !== undefined, {
    message: "a donut or pie shows shares by a breakdown",
    path: ["chart"],
  })
  .refine((m) => !m.stacked || (m.chart === "bar" && !!m.breakdown && m.metrics.length >= 2), {
    message: "stacking is for bars by a breakdown, two metrics or more",
    path: ["stacked"],
  })
  .refine((m) => !m.vertical || (m.chart === "bar" && m.breakdown !== undefined), {
    message: "upright columns are for bars by a breakdown",
    path: ["vertical"],
  })
  .refine((m) => m.chart !== "funnel" || m.metrics.length >= 2, {
    message: "a funnel has at least two steps",
    path: ["metrics"],
  })
  .refine((m) => m.limit === undefined || m.breakdown !== undefined, {
    message: "a limit is for a chart by a breakdown",
    path: ["limit"],
  });

/** How a table's change column writes the change. */
export const CHANGE_AS = ["percent", "difference"] as const;
/** How a table writes a metric's numbers. */
export const NUMBER_STYLES = ["full", "compact"] as const;

export const TableRows = z.union([
  z.object({ breakdown: DimensionKey }).strict(),
  z.object({ period: z.enum(PERIODS) }).strict(),
]);
export type TableRows = z.infer<typeof TableRows>;

export const TableModule = z
  .object({
    ...data,
    type: z.literal("table"),
    rows: TableRows,
    /**
     * A pivot: with rows by a breakdown, a column per period and one for the row's total, for one
     * metric. Never compared: the columns are already the days side by side.
     */
    columns: z
      .object({ period: z.enum(PERIODS) })
      .strict()
      .optional(),
    metrics: metricList(1, 12),
    /** `label` sorts by the row's breakdown value or period. Default: by period, or the first metric, largest first. */
    sort: z
      .object({ by: z.string().max(80), direction: z.enum(["asc", "desc"]) })
      .strict()
      .optional(),
    limit: z.number().int().min(1).max(500).optional(),
    /** A totals row, from its own query, so a rate's total is a ratio of sums. */
    totals: z.boolean().optional(),
    /** Each metric's cells shaded by value, in its column's color, deeper toward the largest shown. */
    shading: z.boolean().optional(),
    /** With a comparison: the change as its own column after each metric, not under the value. */
    change_columns: z.boolean().optional(),
    /** A change column's change: percent (the default) or the difference in the metric's unit. */
    change_as: z.enum(CHANGE_AS).optional(),
    /** Column names instead of the catalog's, by metric key, or `label` for the first column. */
    labels: z.record(z.string().max(80), z.string().trim().min(1).max(60)).optional(),
    /** By metric key: `compact` writes short forms ($1.5K, 6.3K); `full`, the default, every digit. */
    number_style: z.record(ReportMetricKey, z.enum(NUMBER_STYLES)).optional(),
    /** By metric key: the decimals to write, 0 to 4. */
    decimals: z.record(ReportMetricKey, z.number().int().min(0).max(4)).optional(),
  })
  .strict()
  .refine(directionsShown, directionsMessage)
  .refine((m) => Object.keys(m.labels ?? {}).every((k) => k === "label" || m.metrics.includes(k)), {
    message: "a column name is for the first column or a metric the table shows",
    path: ["labels"],
  })
  .refine(
    (m) =>
      [...Object.keys(m.number_style ?? {}), ...Object.keys(m.decimals ?? {})].every((k) =>
        m.metrics.includes(k),
      ),
    { message: "a number style is for a metric the table shows", path: ["number_style"] },
  )
  .refine((m) => m.change_as === undefined || m.change_columns === true, {
    message: "how to write the change is for change columns",
    path: ["change_as"],
  })
  .refine((m) => !m.change_columns || !m.columns, {
    message: "a table with columns by period isn't compared",
    path: ["change_columns"],
  })
  .refine((m) => !m.sort || m.sort.by === "label" || m.metrics.includes(m.sort.by), {
    message: "sort by the label or a metric the table shows",
    path: ["sort", "by"],
  })
  .refine((m) => !m.columns || "breakdown" in m.rows, {
    message: "columns by period need rows by a breakdown",
    path: ["columns"],
  })
  .refine((m) => !m.columns || m.metrics.length === 1, {
    message: "a table with columns by period shows one metric",
    path: ["metrics"],
  });

export const TargetsModule = z
  .object({
    ...base,
    type: z.literal("targets"),
    /** One engagement's targets; absent, every engagement's that ran in the range. */
    engagement: z.guid().optional(),
  })
  .strict();

export const TextModule = z
  .object({
    ...base,
    type: z.literal("text"),
    /** Plain text, blank lines between paragraphs. Never rendered as HTML. */
    body: z.string().max(MAX_TEXT).optional(),
  })
  .strict()
  .refine((m) => m.title !== undefined || (m.body ?? "").trim() !== "", {
    message: "write a heading or some text",
    path: ["body"],
  });

/**
 * One number on its own card: a metric with its change, and optionally its trend and target. A
 * row of them, each its own width, lays out a block of headline numbers beside a chart.
 */
export const ScorecardModule = z
  .object({
    ...data,
    type: z.literal("scorecard"),
    metrics: metricList(1, 1),
    targets: z.boolean().optional(),
    spark: z.boolean().optional(),
  })
  .strict()
  .refine(directionsShown, directionsMessage);

/**
 * A column of its own: the modules that name it stack inside its width, so a half-width column of
 * key numbers and a chart sits beside a tall table. It shows nothing itself, and has no height: it
 * is as tall as what it holds.
 */
export const ColumnModule = z
  .object({
    ...base,
    type: z.literal("column"),
    /** A thin rule along its left edge on wide screens, to set it apart from what's beside it. */
    divider: z.boolean().optional(),
  })
  .strict();

export const MODULE_TYPES = [
  "kpis",
  "scorecard",
  "chart",
  "table",
  "targets",
  "text",
  "column",
] as const;
export type ModuleType = (typeof MODULE_TYPES)[number];

/** The module types that read metrics through the semantic layer. */
export const DATA_MODULE_TYPES = ["kpis", "scorecard", "chart", "table"] as const;

export const Module = z.discriminatedUnion("type", [
  KpisModule,
  ScorecardModule,
  ChartModule,
  TableModule,
  TargetsModule,
  TextModule,
  ColumnModule,
]);
export type Module = z.infer<typeof Module>;
export type KpisModule = z.infer<typeof KpisModule>;
export type ScorecardModule = z.infer<typeof ScorecardModule>;
export type ChartModule = z.infer<typeof ChartModule>;
export type TableModule = z.infer<typeof TableModule>;
export type TargetsModule = z.infer<typeof TargetsModule>;
export type TextModule = z.infer<typeof TextModule>;
export type ColumnModule = z.infer<typeof ColumnModule>;

/**
 * A combo's metrics drawn as lines: those it names, or its last metric, so spend then ROAS reads
 * as spend's bars under ROAS's line.
 */
export function comboLines(m: Pick<ChartModule, "metrics" | "lines">): string[] {
  return m.lines ?? m.metrics.slice(-1);
}

/** A module that reads metrics through the semantic layer. */
export type DataModule = KpisModule | ScorecardModule | ChartModule | TableModule;

export function isDataModule(m: Pick<Module, "type">): m is DataModule {
  return (DATA_MODULE_TYPES as readonly string[]).includes(m.type);
}

const tabShape = <M extends z.ZodType>(module: M) =>
  z
    .object({
      id: TabId,
      name: Title,
      modules: z
        .array(module)
        .max(MAX_MODULES_PER_TAB, `a tab holds at most ${MAX_MODULES_PER_TAB} modules`),
    })
    .strict();

const definitionShape = <M extends z.ZodType>(module: M, onSave: boolean) =>
  z
    .object({
      version: z.literal(DEFINITION_VERSION),
      controls: Controls,
      tabs: z
        .array(tabShape(module))
        .min(1, "a report has at least one tab")
        .max(MAX_TABS, `a report has at most ${MAX_TABS} tabs`),
    })
    .strict()
    .superRefine((d, ctx) => {
      // On read, a module that no longer fits the controls still renders; the compiler copes.
      if (onSave) checkModuleControls(d.controls, d.tabs, ctx);
      const tabs = new Set<string>();
      const modules = new Set<string>();
      d.tabs.forEach((tab, t) => checkColumns(tab.modules, t, ctx));
      d.tabs.forEach((tab, t) => {
        if (tabs.has(tab.id)) {
          ctx.addIssue({
            code: "custom",
            message: "two tabs share an id",
            path: ["tabs", t, "id"],
          });
        }
        tabs.add(tab.id);
        tab.modules.forEach((m: unknown, i) => {
          const id = (m as { id?: unknown }).id;
          if (typeof id !== "string") return;
          if (modules.has(id)) {
            ctx.addIssue({
              code: "custom",
              message: "two modules share an id",
              path: ["tabs", t, "modules", i, "id"],
            });
          }
          modules.add(id);
        });
      });
    });

/**
 * A module's column is a column module on its own tab, and a column doesn't sit in another.
 */
function checkColumns(modules: readonly unknown[], t: number, ctx: z.RefinementCtx) {
  const columns = new Set(
    modules
      .map((m) => m as { id?: unknown; type?: unknown })
      .filter((m) => m.type === "column" && typeof m.id === "string")
      .map((m) => m.id as string),
  );
  modules.forEach((raw, i) => {
    const m = raw as { type?: unknown; column?: unknown };
    if (m.column === undefined) return;
    const path = ["tabs", t, "modules", i, "column"];
    if (m.type === "column") {
      ctx.addIssue({ code: "custom", message: "a column can't sit in another column", path });
    } else if (typeof m.column !== "string" || !columns.has(m.column)) {
      ctx.addIssue({ code: "custom", message: "no column on this tab has that id", path });
    }
  });
}

/**
 * What a module says about the report's controls must fit them: it ignores only controls the
 * report has, takes its own range or comparison exactly when it ignores that control, and its
 * filters with the report's filter controls fit in one query.
 */
function checkModuleControls(
  controls: Controls,
  tabs: readonly { modules: readonly unknown[] }[],
  ctx: z.RefinementCtx,
) {
  const byId = new Map(controls.map((c) => [c.id, c] as const));
  const rangeId = controls.find((c) => c.type === "date_range")?.id;
  const compareId = controls.find((c) => c.type === "compare")?.id;
  tabs.forEach((tab, t) => {
    tab.modules.forEach((raw, i) => {
      const m = raw as {
        type?: unknown;
        ignore_controls?: unknown;
        range?: unknown;
        compare?: unknown;
        filters?: unknown;
      };
      if (!(DATA_MODULE_TYPES as readonly unknown[]).includes(m.type)) return;
      const at = (...rest: (string | number)[]) => ["tabs", t, "modules", i, ...rest];
      const ignored = new Set(
        Array.isArray(m.ignore_controls)
          ? m.ignore_controls.filter((x): x is string => typeof x === "string")
          : [],
      );
      for (const id of ignored) {
        if (!byId.has(id)) {
          ctx.addIssue({
            code: "custom",
            message: `the report has no control "${id}"`,
            path: at("ignore_controls"),
          });
        }
      }
      const own = [
        ["range", rangeId, "date range"],
        ["compare", compareId, "comparison"],
      ] as const;
      for (const [key, id, words] of own) {
        const ignores = id !== undefined && ignored.has(id);
        if (ignores && m[key] === undefined) {
          ctx.addIssue({
            code: "custom",
            message: `a module that ignores the report's ${words} sets its own`,
            path: at(key),
          });
        } else if (!ignores && m[key] !== undefined) {
          ctx.addIssue({
            code: "custom",
            message: `a module sets its own ${words} only when it ignores the report's`,
            path: at(key),
          });
        }
      }
      const dimensions = new Set<string>();
      if (Array.isArray(m.filters)) {
        for (const f of m.filters as { dimension?: unknown }[]) {
          if (typeof f?.dimension === "string") dimensions.add(f.dimension);
        }
      }
      for (const c of controls) {
        if (c.type === "filter" && !ignored.has(c.id)) dimensions.add(c.dimension);
      }
      if (dimensions.size > MAX_QUERY_FILTERS) {
        ctx.addIssue({
          code: "custom",
          message: `with the report's filters, a module filters at most ${MAX_QUERY_FILTERS} dimensions`,
          path: at("filters"),
        });
      }
    });
  });
}

/** A whole definition, every module checked: what a save must pass. */
export const ReportDefinition = definitionShape(Module, true);
export type ReportDefinition = z.infer<typeof ReportDefinition>;

/** A module as read back: parsed, or the reason it can't be shown, so the rest of its tab still renders. */
export type ReadModule =
  { ok: true; module: Module } | { ok: false; id: string; problems: string[] };

export interface ReadTab {
  id: string;
  name: string;
  modules: ReadModule[];
}

export interface ReadDefinition {
  version: typeof DEFINITION_VERSION;
  controls: Controls;
  tabs: ReadTab[];
}

/** A stored definition with its modules left unchecked, so each is checked on its own. */
const Envelope = definitionShape(z.looseObject({ id: z.unknown().optional() }), false);

/**
 * Reads a stored definition. The report's frame (version, controls, tabs) must parse; each module
 * is checked on its own, and one that doesn't parse comes back with its problems instead of
 * failing the report. A version newer than this build knows is refused.
 */
export function readDefinition(
  raw: unknown,
): { ok: true; definition: ReadDefinition } | { ok: false; problems: string[] } {
  const version = (raw as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > DEFINITION_VERSION) {
    return { ok: false, problems: ["This report was saved by a newer version of Backcast."] };
  }
  const frame = Envelope.safeParse(raw);
  if (!frame.success) return { ok: false, problems: describeIssues(frame.error, raw) };
  return {
    ok: true,
    definition: {
      version: DEFINITION_VERSION,
      controls: frame.data.controls,
      tabs: frame.data.tabs.map((tab) => ({
        id: tab.id,
        name: tab.name,
        modules: tab.modules.map((m, i): ReadModule => {
          const parsed = Module.safeParse(m);
          if (parsed.success) return { ok: true, module: parsed.data };
          const id = typeof m.id === "string" ? m.id : `module-${i + 1}`;
          return {
            ok: false,
            id,
            problems: parsed.error.issues.map((issue) => issueText(issue, m)),
          };
        }),
      })),
    },
  };
}

/** Checks a definition before it's saved. Every problem is returned, in words. */
export function checkDefinition(
  raw: unknown,
): { ok: true; definition: ReportDefinition } | { ok: false; problems: string[] } {
  const parsed = ReportDefinition.safeParse(raw);
  return parsed.success
    ? { ok: true, definition: parsed.data }
    : { ok: false, problems: describeIssues(parsed.error, raw) };
}

const PATH_WORDS: Record<string, string> = {
  metrics: "Metrics",
  directions: "Directions",
  breakdown: "Breakdown",
  chart: "Chart",
  limit: "Limit",
  lines: "Lines",
  stacked: "Stacked",
  shading: "Shading",
  change_columns: "Change columns",
  change_as: "Change as",
  labels: "Column names",
  number_style: "Number style",
  decimals: "Decimals",
  vertical: "Upright",
  sort: "Sort",
  rows: "Rows",
  filters: "Filters",
  ignore_controls: "Ignored controls",
  default: "Default",
  dimension: "Dimension",
  body: "Text",
  title: "Title",
  subtitle: "Subtitle",
  height: "Height",
  name: "Name",
  id: "Id",
  range: "Date range",
  compare: "Comparison",
  controls: "Controls",
};

/** One issue in words: "Tab 1, module 2 (chart): Metrics: a chart by a breakdown shows one metric". */
function issueText(issue: z.core.$ZodIssue, root: unknown): string {
  const parts: string[] = [];
  let node: unknown = root;
  const path = [...issue.path];
  while (path.length > 0) {
    const key = path.shift();
    if (key === "controls" && typeof path[0] === "number") {
      const c = path.shift() as number;
      parts.push(`Control ${c + 1}`);
      node = (node as { controls?: unknown[] })?.controls?.[c];
    } else if (key === "tabs" && typeof path[0] === "number") {
      const t = path.shift() as number;
      parts.push(`Tab ${t + 1}`);
      node = (node as { tabs?: unknown[] })?.tabs?.[t];
    } else if (key === "modules" && typeof path[0] === "number") {
      const i = path.shift() as number;
      node = (node as { modules?: unknown[] })?.modules?.[i];
      const type = (node as { type?: unknown })?.type;
      parts.push(`module ${i + 1}${typeof type === "string" ? ` (${type})` : ""}`);
    } else if (typeof key === "string") {
      parts.push(PATH_WORDS[key] ?? key);
      node = (node as Record<string, unknown> | undefined)?.[key];
    }
  }
  return parts.length > 0 ? `${parts.join(", ")}: ${issue.message}` : issue.message;
}

function describeIssues(error: z.ZodError, root: unknown): string[] {
  return [...new Set(error.issues.map((issue) => issueText(issue, root)))];
}

/** Every metric a definition reads, once each, in order of first use. */
export function metricsOf(definition: {
  tabs: readonly { modules: readonly Module[] }[];
}): string[] {
  const seen = new Set<string>();
  for (const tab of definition.tabs) {
    for (const m of tab.modules) if (isDataModule(m)) for (const k of m.metrics) seen.add(k);
  }
  return [...seen];
}
