// What a saved report's modules show, worked out from query answers (ADR 0019). Pure, so each rule
// is unit tested: labels for metrics and dimension values, rows sorted and cut for tables and bar
// charts, and text split into paragraphs. Numbers stay exact decimal strings until they're drawn.
import { isCustomMetricQueryKey, PickedMetricKey, type QueryResponse } from "@backcast/core";
import {
  comboLines,
  type ColumnModule,
  type Module,
  MAX_DONUT_SLICES,
  type ChartModule,
  type Direction,
  type TableModule,
} from "@backcast/reporting";
import { getMetric, metricInfo, type MetricInfo, type MetricNames } from "@backcast/semantic";
import {
  baseKey,
  groupOf,
  num,
  tableLines,
  unnamedIn,
  valueLabel,
} from "@backcast/report-run/view";
import { formatValue, type FormatOptions, type ValueUnit } from "@backcast/ui";
import { stepsCrossSources } from "./funnel-sources.ts";

export { metricInfo, type MetricInfo, type MetricNames };
export {
  APPROXIMATE_NOTE,
  BUILT_IN_BREAKDOWNS,
  POST_FORMATS,
  breakdownRows,
  comparedDays,
  countryName,
  dimensionLabel,
  dimensionPhrase,
  fileLabel,
  groupOf,
  isApproximate,
  isBuiltInDimension,
  metricNames,
  tableLines,
  unnamedIn,
  valueLabel,
  type BreakdownRow,
  type TableLine,
} from "@backcast/report-run/view";

/** Whether a key is a field a connection picked (ADR 0044): `field.<name>@<source>`. */
const isPickedMetricKey = (key: string) => PickedMetricKey.safeParse(key).success;

export interface Bar {
  value: string | null;
  label: string;
  amount: string | null;
  previous?: string | null | undefined;
  /** A raw value the breakdown's lookup has no name for yet (ADR 0043). */
  unnamed?: true;
}

/**
 * A breakdown's bars, largest first, at most `limit` of them; values with no data go last. `more`
 * counts the values left out, so the chart can say so: a rate can't be summed into an "Other" bar.
 */
export function breakdownBars(
  response: QueryResponse,
  dimension: string,
  metric: string,
  limit: number | undefined,
): { bars: Bar[]; more: number } {
  const compare = response.compare_rows;
  const unnamed = unnamedIn(response, dimension);
  const all = response.rows.map((row, i): Bar => {
    const value = groupOf(row, dimension);
    return {
      value,
      label: valueLabel(dimension, value),
      amount: row.values[metric] ?? null,
      previous: compare ? (compare[i]?.values[metric] ?? null) : undefined,
      ...(value !== null && unnamed.has(value) ? { unnamed: true as const } : {}),
    };
  });
  all.sort((a, b) => {
    const x = num(a.amount);
    const y = num(b.amount);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return y - x;
  });
  const shown = limit === undefined ? all : all.slice(0, limit);
  return { bars: shown, more: all.length - shown.length };
}

/** A place a map shades: its value under the dimension (a state's name, a country's code). */
export interface MapPlace extends Bar {
  value: string;
  amount: string;
}

/**
 * A map's places, largest first: those with a place and a number. `unplaced` is the row for an
 * unknown place (null, or blank), which the map can't draw but its table lists; `blank` counts places with
 * no data for the metric.
 */
export function mapPlaces(
  response: QueryResponse,
  dimension: string,
  metric: string,
): { places: MapPlace[]; unplaced: Bar | undefined; blank: number } {
  const { bars } = breakdownBars(response, dimension, metric, undefined);
  const places = bars.filter(
    (b): b is MapPlace => b.value !== null && b.value !== "" && b.amount !== null,
  );
  return {
    places,
    unplaced: bars.find((b) => (b.value === null || b.value === "") && b.amount !== null),
    blank: bars.filter((b) => b.value !== null && b.value !== "" && b.amount === null).length,
  };
}

/**
 * The metrics bars by a breakdown draw: those in the first metric's unit, so one value axis holds
 * them all; the rest are `left`. Stacked only when asked and every metric drawn adds up.
 */
export function barParts(
  module: Pick<ChartModule, "metrics" | "directions" | "stacked">,
  names?: MetricNames,
): {
  parts: MetricInfo[];
  left: MetricInfo[];
  stacked: boolean;
} {
  const all = module.metrics.map((k) => metricInfo(k, module.directions, names));
  const unit = all[0]?.unit;
  const parts = all.filter((m) => m.unit === unit);
  return {
    parts,
    left: all.filter((m) => m.unit !== unit),
    stacked: module.stacked === true && parts.length > 1 && parts.every((m) => canShare(m.key)),
  };
}

/**
 * Whether a metric's values can be shown as shares of a whole: a sum, never a rate or a measure
 * that can't be added across values (a snapshot, weekly reach). A custom metric is a sum.
 */
export function canShare(key: string): boolean {
  // A custom metric (ADR 0044) may be a rate, or a total across sources, which never add up into
  // a whole, so it isn't drawn as shares; nor is a picked field, which may count people per
  // period, or overlap across a picked dimension's values.
  if (isCustomMetricQueryKey(key) || isPickedMetricKey(key)) return false;
  const m = getMetric(baseKey(key));
  if (!m) return true;
  return m.aggregation === "sum" && m.additive;
}

export interface Slice {
  label: string;
  /** The value, as the semantic layer gave it; for "Other", the rest summed for display. */
  amount: string;
  /** Of the total of every value above zero, 0 to 1. */
  share: number;
  /** The compared period's value, when there's a comparison; none for "Other". */
  previous?: string | null | undefined;
  other?: boolean;
}

/**
 * A donut's slices: each value above zero, largest first. At most `limit` slices (2 to
 * MAX_DONUT_SLICES, that by default); past that the smallest are summed as one "Other", so the
 * shares come to the whole. `left` counts values at or below zero, or with no data, which a share
 * can't show. For a metric `canShare` allows.
 */
export function donutSlices(
  response: QueryResponse,
  dimension: string,
  metric: string,
  limit: number | undefined,
): { slices: Slice[]; left: number } {
  const compare = response.compare_rows;
  const all = response.rows.map((row, i) => {
    const amount = row.values[metric] ?? null;
    const previous = compare ? (compare[i]?.values[metric] ?? null) : undefined;
    return {
      label: valueLabel(dimension, groupOf(row, dimension)),
      amount,
      n: num(amount),
      previous,
    };
  });
  const positive = all
    .filter((r): r is typeof r & { amount: string; n: number } => r.n !== null && r.n > 0)
    .sort((a, b) => b.n - a.n);
  const total = positive.reduce((sum, r) => sum + r.n, 0);
  const cap = Math.max(2, Math.min(limit ?? MAX_DONUT_SLICES, MAX_DONUT_SLICES));
  const shown = positive.length > cap ? positive.slice(0, cap - 1) : positive;
  const slices: Slice[] = shown.map((r) => ({
    label: r.label,
    amount: r.amount,
    share: r.n / total,
    previous: r.previous,
  }));
  const rest = positive.slice(shown.length);
  if (rest.length > 0) {
    // Drawn only: the semantic layer's exact values are summed for display, never stored.
    const sum = rest.reduce((s, r) => s + r.n, 0);
    slices.push({ label: "Other", amount: String(sum), share: sum / total, other: true });
  }
  return { slices, left: all.length - positive.length };
}

export interface ComboPart extends MetricInfo {
  draw: "bar" | "line";
}

/**
 * A combo's series, in the module's order: each metric as bars or a line, by its `lines`. A chart
 * has at most two value axes, one per unit (ADR 0019), so a metric in a third unit is left out,
 * named in `left` for the chart to say so. `axes` are the units drawn, left axis first.
 */
export function comboParts(
  module: Pick<ChartModule, "metrics" | "lines" | "directions">,
  names?: MetricNames,
): {
  parts: ComboPart[];
  left: MetricInfo[];
  axes: ValueUnit[];
} {
  const lines = comboLines(module);
  const units: ValueUnit[] = [];
  const parts: ComboPart[] = [];
  const left: MetricInfo[] = [];
  for (const key of module.metrics) {
    const m = metricInfo(key, module.directions, names);
    if (!units.includes(m.unit)) {
      if (units.length === 2) {
        left.push(m);
        continue;
      }
      units.push(m.unit);
    }
    parts.push({ ...m, draw: lines.includes(key) ? "line" : "bar" });
  }
  return { parts, left, axes: units };
}

export interface Step {
  key: string;
  label: string;
  /** The step's total, as the semantic layer gave it. */
  amount: string | null;
  previous?: string | null | undefined;
  /** Of the step before, 0 up; null for the first step, or when it can't be worked out. */
  rate: number | null;
  /**
   * Set when this step and the one before read different sources (ADR 0042), each by name: Backcast
   * never divides one source by another, so there's no rate between them.
   */
  across?: { from: string; to: string } | undefined;
  /** Of the widest step in the same unit, 0 to 1, for the bar. */
  width: number;
}

/** A step's source by name: "Google Ads", a sheet's, or a custom metric's label. */
function sourceName(key: string, names?: MetricNames): string {
  const info = metricInfo(key, undefined, names);
  // A custom metric across sources (ADR 0045) is its own: named by its label.
  if (isCustomMetricQueryKey(key)) return info.source ?? info.label;
  return info.source ?? "every source";
}

/**
 * A funnel's steps, in the module's order, from its one total row. A step's rate is its total over
 * the step before's (a ratio of sums), only between two counts that add up and read the same
 * source: there's no rate from spend to clicks, from a step with no data or zero, or from Google
 * Ads clicks to Shopify orders (ADR 0042: Backcast never divides one source by another).
 */
export function funnelSteps(
  response: QueryResponse,
  metrics: readonly string[],
  directions?: Partial<Record<string, Direction>> | undefined,
  names?: MetricNames,
): Step[] {
  const row = response.rows[0];
  const before = response.compare_rows?.[0];
  const values = metrics.map((key) => row?.values[key] ?? null);
  // A bar is against the widest step in the same unit: dollars and clicks never share a scale.
  const widest = new Map<string, number>();
  metrics.forEach((key, i) => {
    const unit = metricInfo(key, undefined, names).unit;
    widest.set(unit, Math.max(widest.get(unit) ?? 0, num(values[i]) ?? 0));
  });
  const counts = (key: string) =>
    metricInfo(key, undefined, names).unit === "count" && canShare(key);
  return metrics.map((key, i) => {
    const amount = values[i] ?? null;
    const n = num(amount);
    const prevKey = metrics[i - 1];
    const prev = i > 0 ? num(values[i - 1]) : null;
    const across = prevKey !== undefined && stepsCrossSources(prevKey, key);
    const rate =
      prevKey !== undefined &&
      !across &&
      counts(key) &&
      counts(prevKey) &&
      n !== null &&
      prev !== null &&
      prev > 0
        ? n / prev
        : null;
    return {
      key,
      label: metricInfo(key, directions, names).label,
      amount,
      previous: response.compare_rows ? (before?.values[key] ?? null) : undefined,
      rate,
      ...(across && prevKey !== undefined
        ? { across: { from: sourceName(prevKey, names), to: sourceName(key, names) } }
        : {}),
      width:
        n !== null && n > 0 ? n / (widest.get(metricInfo(key, undefined, names).unit) ?? n) : 0,
    };
  });
}

export interface PivotGrid {
  /** One per period, oldest first. */
  columns: { from: string; to: string; label: string }[];
  /** In the table's order, cut to its limit; `total` is the row's own total, a ratio of sums. */
  rows: { key: string; label: string; cells: (string | null)[]; total: string | null }[];
  more: number;
  /** With totals: each period's total, then the whole's. */
  totals?: { cells: (string | null)[]; total: string | null } | undefined;
}

/**
 * A pivot's grid. Rows come from `main` (each value's total for the days, sorted and cut as any
 * table by a breakdown), columns from `cells` (the same values by period). A cell with no row in
 * `cells` is no data, never zero.
 */
export function pivotGrid(
  module: Pick<TableModule, "rows" | "metrics" | "sort" | "limit">,
  main: QueryResponse,
  cells: QueryResponse,
  periodLabel: (row: { from: string; to: string }) => string,
  totals?: { whole?: QueryResponse | undefined; columns?: QueryResponse | undefined } | undefined,
): PivotGrid {
  const dimension = "breakdown" in module.rows ? module.rows.breakdown : "";
  const metric = module.metrics[0] ?? "";
  const seen = new Set<string>();
  const columns: PivotGrid["columns"] = [];
  for (const row of cells.rows) {
    // A period that starts after the last complete day has no data yet: no column, as a chart's
    // line stops there.
    if (seen.has(row.from) || row.from > cells.meta.complete_through) continue;
    seen.add(row.from);
    columns.push({ from: row.from, to: row.to, label: periodLabel(row) });
  }
  columns.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const cellOf = new Map<string, string | null>();
  const id = (value: string | null, from: string) =>
    `${value === null ? "\u0000" : `v${value}`}|${from}`;
  for (const row of cells.rows) {
    cellOf.set(id(groupOf(row, dimension), row.from), row.values[metric] ?? null);
  }
  const { lines, more } = tableLines(module, main, () => "");
  const rows = lines.map((line) => ({
    key: line.key,
    label: line.label,
    cells: columns.map((c) => cellOf.get(id(line.value ?? null, c.from)) ?? null),
    total: line.values[metric] ?? null,
  }));
  // Either half of the totals row shows if its request answered; the other is no data.
  const byPeriod = new Map(totals?.columns?.rows.map((r) => [r.from, r.values[metric] ?? null]));
  return {
    columns,
    rows,
    more,
    totals:
      totals && (totals.whole || totals.columns)
        ? {
            cells: columns.map((c) => byPeriod.get(c.from) ?? null),
            total: totals.whole?.rows[0]?.values[metric] ?? null,
          }
        : undefined,
  };
}

/** A text module's body as paragraphs: split on blank lines, each trimmed, empty ones dropped. */
export function paragraphs(body: string | undefined): string[] {
  return (body ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

/**
 * The points of a small trend line in a 100 by 24 box, or null with fewer than two values. Gaps
 * (no data) break the line rather than drop to zero.
 */
export function sparkPaths(values: readonly (string | null)[]): string | null {
  const nums = values.map((v) => (v === null ? null : Number(v)));
  const known = nums.filter((n): n is number => n !== null && Number.isFinite(n));
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const span = max - min || 1;
  const step = nums.length > 1 ? 100 / (nums.length - 1) : 0;
  let path = "";
  let open = false;
  nums.forEach((n, i) => {
    if (n === null || !Number.isFinite(n)) {
      open = false;
      return;
    }
    const x = (i * step).toFixed(2);
    const y = (22 - ((n - min) / span) * 20).toFixed(2);
    path += `${open ? "L" : "M"}${x} ${y} `;
    open = true;
  });
  return path.trim();
}

/** How a table writes one metric's numbers: its number style and decimals, when it set them. */
export function tableNumbers(
  module: Pick<TableModule, "number_style" | "decimals">,
  key: string,
): Pick<FormatOptions, "compact" | "decimals"> {
  return {
    compact: module.number_style?.[key] === "compact" || undefined,
    decimals: module.decimals?.[key],
  };
}

/**
 * Each metric's largest value (by size) among the rows shown, for shading: never the totals row,
 * which would be the largest in every column and wash the rest out.
 */
export function columnMax(
  rows: readonly { values: Record<string, string | null | undefined> }[],
  keys: readonly string[],
): Record<string, number> {
  return Object.fromEntries(
    keys.map((k) => [
      k,
      Math.max(0, ...rows.map((r) => Math.abs(num(r.values[k]) ?? 0)).filter(Number.isFinite)),
    ]),
  );
}

/** Lightest and deepest shade, as a share of the column's color, short of solid so text reads. */
const SHADE_MIN = 6;
const SHADE_MAX = 36;

/**
 * A cell's shading: its column's `--viz-N` color, deeper the closer it is to the column's largest.
 * None for no data or zero.
 */
export function shade(
  value: string | null | undefined,
  max: number,
  column: number,
): string | undefined {
  const n = num(value);
  if (n === null || !Number.isFinite(n) || n === 0 || max <= 0) return undefined;
  const share = Math.round(SHADE_MIN + (SHADE_MAX - SHADE_MIN) * Math.min(Math.abs(n) / max, 1));
  return `color-mix(in oklab, var(--viz-${(column % 6) + 1}) ${share}%, transparent)`;
}

/**
 * A change column's difference, in words and the metric's unit ("up $1,204", "down 0.40 points"),
 * or null without both values. A percentage's difference is in points, not a percent of a percent.
 */
export function differenceWords(
  value: string | null | undefined,
  previous: string | null | undefined,
  opts: FormatOptions,
): string | null {
  const now = num(value);
  const then = num(previous);
  if (now === null || then === null) return null;
  const d = now - then;
  const write = (n: number) =>
    opts.unit === "percent"
      ? new Intl.NumberFormat(opts.locale, {
          minimumFractionDigits: opts.decimals ?? 2,
          maximumFractionDigits: opts.decimals ?? 2,
        }).format(n)
      : (formatValue(n, opts) ?? "");
  const size = write(Math.abs(d));
  // A change too small to write ("up $0") is no change, as written.
  if (size === write(0)) return "no change";
  if (opts.unit !== "percent") return `${d > 0 ? "up" : "down"} ${size}`;
  return `${d > 0 ? "up" : "down"} ${size} ${size === write(1) ? "point" : "points"}`;
}

/** A tab's runs as the page lays them out: each column with the runs inside it, in order. */
export function inColumns<R extends { kind: string; module?: Module }>(
  runs: readonly R[],
): ({ column: ColumnModule; inside: R[] } | { column: null; run: R })[] {
  const columns = new Map<string, R[]>();
  for (const r of runs) {
    if (r.kind === "ready" && r.module?.type === "column") columns.set(r.module.id, []);
  }
  const out: ({ column: ColumnModule; inside: R[] } | { column: null; run: R })[] = [];
  for (const r of runs) {
    const m = r.kind === "ready" ? r.module : undefined;
    if (m?.type === "column") {
      out.push({ column: m, inside: columns.get(m.id) ?? [] });
    } else if (m?.column !== undefined && columns.has(m.column)) {
      columns.get(m.column)?.push(r);
    } else {
      out.push({ column: null, run: r });
    }
  }
  return out;
}
