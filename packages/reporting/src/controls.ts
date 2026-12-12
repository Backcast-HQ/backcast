// A report's controls (ADR 0019): the date range, the comparison, and filters on any dimension, in
// the order they show above the tabs. The builder decides each one's default and whether a viewer
// can change it. A viewer's picks travel in the URL; `readControlValues` keeps only picks for
// interactive controls, in each control's shape, so a viewer can change nothing the builder locked.
import {
  Day,
  DimensionKey,
  EARLIEST_QUERY_DAY,
  MAX_FILTER_VALUE_LENGTH,
  MAX_QUERY_DAYS,
  MAX_QUERY_FILTERS,
} from "@backcast/core/query";
import { z } from "zod";
import { daysIn, RANGE_PRESETS, resolvePreset, type DayRange } from "./dates.ts";

export const MAX_CONTROLS = 12;
export const MAX_FILTER_VALUES = 200;

export const COMPARES = ["previous_period", "previous_year", "none"] as const;
export type Compare = (typeof COMPARES)[number];

export const ReportRange = z.union([
  z.enum(RANGE_PRESETS),
  z
    .object({ from: Day, to: Day })
    .strict()
    .refine((r) => r.from <= r.to, { message: "from is after to", path: ["from"] })
    .refine((r) => r.from >= EARLIEST_QUERY_DAY, {
      message: `from is before ${EARLIEST_QUERY_DAY}`,
      path: ["from"],
    })
    .refine((r) => daysIn(r) <= MAX_QUERY_DAYS, {
      message: `a range covers at most ${MAX_QUERY_DAYS} days`,
      path: ["to"],
    }),
]);
export type ReportRange = z.infer<typeof ReportRange>;

/** The values a filter keeps (null: "(not set)"). Empty keeps every value. */
export const FilterValues = z
  .array(z.string().max(MAX_FILTER_VALUE_LENGTH).nullable())
  .max(MAX_FILTER_VALUES)
  .refine((v) => new Set(v).size === v.length, "each value once");

/** Unique in its report; it keys the control's value in the URL. */
export const ControlId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, numbers and hyphens, up to 40");

const controlBase = {
  id: ControlId,
  label: z.string().trim().min(1, "can't be empty").max(60).optional(),
  /** A viewer can change it, in the app and on a share link. Locked: fixed at `default`. */
  interactive: z.boolean(),
};

export const DateRangeControl = z
  .object({ ...controlBase, type: z.literal("date_range"), default: ReportRange })
  .strict();
export const CompareControl = z
  .object({ ...controlBase, type: z.literal("compare"), default: z.enum(COMPARES) })
  .strict();
export const FilterControl = z
  .object({
    ...controlBase,
    type: z.literal("filter"),
    /** A built-in dimension (`platform`, `campaign_name`, `web.*`, `search.*`) or a custom one. */
    dimension: DimensionKey,
    default: FilterValues,
  })
  .strict();

export const Control = z.discriminatedUnion("type", [
  DateRangeControl,
  CompareControl,
  FilterControl,
]);
export type Control = z.infer<typeof Control>;
export type DateRangeControl = z.infer<typeof DateRangeControl>;
export type CompareControl = z.infer<typeof CompareControl>;
export type FilterControl = z.infer<typeof FilterControl>;

/** One date range and one comparison, then up to five filters, each on its own dimension. */
export const Controls = z
  .array(Control)
  .max(MAX_CONTROLS, `a report has at most ${MAX_CONTROLS} controls`)
  .superRefine((controls, ctx) => {
    for (const type of ["date_range", "compare"] as const) {
      if (controls.filter((c) => c.type === type).length !== 1) {
        ctx.addIssue({
          code: "custom",
          message: `a report has exactly one ${type === "date_range" ? "date range" : "comparison"} control`,
        });
      }
    }
    const ids = new Set<string>();
    const dimensions = new Set<string>();
    controls.forEach((c, i) => {
      if (ids.has(c.id)) {
        ctx.addIssue({ code: "custom", message: "two controls share an id", path: [i, "id"] });
      }
      ids.add(c.id);
      if (c.type !== "filter") return;
      if (dimensions.has(c.dimension)) {
        ctx.addIssue({
          code: "custom",
          message: "two filter controls share a dimension",
          path: [i, "dimension"],
        });
      }
      dimensions.add(c.dimension);
    });
    if (dimensions.size > MAX_QUERY_FILTERS) {
      ctx.addIssue({
        code: "custom",
        message: `a report has at most ${MAX_QUERY_FILTERS} filter controls`,
      });
    }
  });
export type Controls = z.infer<typeof Controls>;

export const DEFAULT_CONTROLS: Controls = [
  { id: "range", type: "date_range", default: "last_month", interactive: true },
  { id: "compare", type: "compare", default: "previous_period", interactive: true },
];

/** A control's value, by type: a range, a comparison, or the values a filter keeps. */
export type ControlValue = ReportRange | Compare | readonly (string | null)[];
export type ControlValues = Readonly<Record<string, ControlValue>>;

const valueSchema = (c: Control): z.ZodType<ControlValue> =>
  c.type === "date_range" ? ReportRange : c.type === "compare" ? z.enum(COMPARES) : FilterValues;

/**
 * A viewer's picks from the URL's `c` (JSON keyed by control id). Keeps a pick only for an
 * interactive control and only in its shape; anything else, or unreadable JSON, is dropped and
 * that control's default stands. The team's view and a shared view read the URL with this alone.
 */
export function readControlValues(
  controls: Controls,
  raw: string | null | undefined,
): ControlValues {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const values: Record<string, ControlValue> = {};
  for (const c of controls) {
    if (!c.interactive || !Object.hasOwn(parsed, c.id)) continue;
    const value = valueSchema(c).safeParse((parsed as Record<string, unknown>)[c.id]);
    if (value.success) values[c.id] = value.data;
  }
  return values;
}

/** The URL's `c` for these picks: only interactive controls that differ from their default; null if none. */
export function writeControlValues(controls: Controls, values: ControlValues): string | null {
  const kept: Record<string, ControlValue> = {};
  for (const c of controls) {
    const v = values[c.id];
    if (!c.interactive || v === undefined) continue;
    if (JSON.stringify(v) !== JSON.stringify(c.default)) kept[c.id] = v;
  }
  return Object.keys(kept).length > 0 ? JSON.stringify(kept) : null;
}

/** A filter control as it applies to this view: its value, from the viewer or the default. */
export interface ResolvedFilter {
  id: string;
  dimension: string;
  /** Empty keeps every value: no filter is sent. */
  values: readonly (string | null)[];
}

/** Every control's value for one view, with days resolved against the brand's today. */
export interface ResolvedControls {
  range: { id: string; days: DayRange };
  compare: { id: string; value: Compare };
  filters: ResolvedFilter[];
}

export function resolveRange(range: ReportRange, today: string): DayRange {
  return typeof range === "string" ? resolvePreset(range, today) : range;
}

/**
 * Each control's value: the viewer's pick for an interactive one (already checked by
 * `readControlValues`), else its default. A locked control always takes its default.
 */
export function resolveControls(
  controls: Controls,
  values: ControlValues,
  today: string,
): ResolvedControls {
  const pick = <T extends ControlValue>(c: Control, fallback: T): T =>
    c.interactive && values[c.id] !== undefined ? (values[c.id] as T) : fallback;
  let range: ResolvedControls["range"] | undefined;
  let compare: ResolvedControls["compare"] | undefined;
  const filters: ResolvedFilter[] = [];
  for (const c of controls) {
    if (c.type === "date_range") {
      range = { id: c.id, days: resolveRange(pick(c, c.default), today) };
    } else if (c.type === "compare") {
      compare = { id: c.id, value: pick(c, c.default) };
    } else {
      filters.push({ id: c.id, dimension: c.dimension, values: pick(c, c.default) });
    }
  }
  return {
    range: range ?? { id: "", days: resolvePreset("last_month", today) },
    compare: compare ?? { id: "", value: "previous_period" },
    filters,
  };
}

/**
 * The filters a filter control's picker reads its values under: every locked filter control with
 * values, other than the control itself, so a picker never lists a value a locked filter keeps
 * out (ADR 0019).
 */
export function pickerFilters(
  controls: Controls,
  controlId: string,
): { dimension: string; values: (string | null)[] }[] {
  return controls.flatMap((c) =>
    c.type === "filter" && !c.interactive && c.id !== controlId && c.default.length > 0
      ? [{ dimension: c.dimension, values: [...c.default] }]
      : [],
  );
}
