// What a share link can open (ADR 0020): each kind of shareable view, the controls it saves, and
// when a link chosen to run "through" a day stops. Pure, so it's tested without a database.
//
// No kind has an internal-targets control, and each schema is strict, so a stored `internal` (or
// anything else unknown) fails the parse and the link doesn't open rather than widening it.
import type { ShareView } from "@backcast/db";
import { z } from "zod";
import {
  COMPARES,
  OVERVIEW_METRICS,
  RANGES,
  type CompareKey,
  type OverviewMetric,
  type RangeKey,
} from "./overview.ts";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const keysOf = <T extends object>(o: T) => Object.keys(o) as [Extract<keyof T, string>];

export const ReportControls = z.strictObject({
  /** `latest`: the last complete month whenever it's opened. Or one month, `YYYY-MM`. */
  month: z.union([z.literal("latest"), z.string().regex(MONTH)]),
});
export type ReportControls = z.infer<typeof ReportControls>;

export const OverviewControls = z.strictObject({
  range: z.enum(keysOf(RANGES)),
  compare: z.enum(keysOf(COMPARES)),
  metric: z.enum(OVERVIEW_METRICS as [OverviewMetric, ...OverviewMetric[]]).nullable(),
});
export type OverviewControls = z.infer<typeof OverviewControls>;

/** A saved report's link saves no controls: its reader gets the report's own, as published. */
export const SavedReportControls = z.strictObject({});

/** A view a link opens, with its controls read. */
export type SharedView =
  | { kind: "brand_report"; brandId: string; controls: ReportControls }
  | {
      kind: "brand_overview";
      brandId: string;
      controls: { range: RangeKey; compare: CompareKey; metric: OverviewMetric | null };
    }
  | { kind: "saved_report"; brandId: string; reportId: string; controls: Record<string, never> };

/**
 * The view a stored link of `brandId` names, or null when its controls don't parse for its kind.
 * A brand's own views name the brand; a saved report's names the report.
 */
export function readShareView(view: ShareView, brandId: string): SharedView | null {
  switch (view.kind) {
    case "saved_report": {
      const controls = SavedReportControls.safeParse(view.controls);
      return controls.success
        ? { kind: view.kind, brandId, reportId: view.id, controls: {} }
        : null;
    }
    case "brand_report": {
      const controls = ReportControls.safeParse(view.controls);
      return controls.success && view.id === brandId
        ? { kind: view.kind, brandId, controls: controls.data }
        : null;
    }
    case "brand_overview": {
      const controls = OverviewControls.safeParse(view.controls);
      return controls.success && view.id === brandId
        ? { kind: view.kind, brandId, controls: controls.data }
        : null;
    }
    default:
      return null;
  }
}

/** A control in a view's definition: the values it takes, and whether a reader may change it. */
export interface ControlDefinition {
  schema: z.ZodType;
  /** Interactive: a reader may pick another value. Locked: it stays as saved. */
  interactive: boolean;
}

/**
 * Each built-in view's control definitions (ADR 0020). Saved reports (ADR 0019) carry their own in
 * the report's definition, read with `readControlValues`, so they have none here; the brand's own
 * views have none, so their interactive controls are the dates and the comparison. A link stores every control's value; a
 * reader may change only the interactive ones, each checked by its own schema.
 */
export const VIEW_CONTROLS = {
  brand_report: {
    // A reader picks a month; "latest" is the team's choice, saved with the link.
    month: { schema: z.string().regex(MONTH), interactive: true },
  },
  brand_overview: {
    range: { schema: z.enum(keysOf(RANGES)), interactive: true },
    compare: { schema: z.enum(keysOf(COMPARES)), interactive: true },
    metric: {
      schema: z.enum(OVERVIEW_METRICS as [OverviewMetric, ...OverviewMetric[]]),
      interactive: false,
    },
  },
  saved_report: {},
} as const satisfies Record<SharedView["kind"], Record<string, ControlDefinition>>;

type Params = Readonly<Record<string, string | string[] | undefined>>;

/**
 * A reader's changes to a view, from the shared page's URL: only the view's interactive controls,
 * each only with a value its schema accepts. Every other parameter is ignored, so nothing a reader
 * sends can widen what the link shows.
 */
export function readerControls(view: SharedView, params: Params): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, def] of Object.entries(VIEW_CONTROLS[view.kind]) as [
    string,
    ControlDefinition,
  ][]) {
    if (!def.interactive || !Object.hasOwn(params, key)) continue;
    const raw = params[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value !== undefined && def.schema.safeParse(value).success) out[key] = value;
  }
  return out;
}

/** The view to store for a link: its kind, what it names, and its controls as plain JSON. */
export function shareViewFor(view: SharedView): ShareView {
  const id = view.kind === "saved_report" ? view.reportId : view.brandId;
  return { kind: view.kind, id, controls: { ...view.controls } };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A time zone's offset from UTC at an instant, in milliseconds. */
function offsetMs(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return local - Math.floor(at / 1000) * 1000;
}

/**
 * When a link chosen to run through `day` stops: the start of the next day in the brand's
 * reporting time zone, the zone its numbers are counted in. Null for a day that isn't one.
 */
export function expiryFor(day: string, timeZone: string): Date | null {
  if (!DAY.test(day)) return null;
  const next = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  if (Number.isNaN(next) || new Date(next - 86_400_000).toISOString().slice(0, 10) !== day) {
    return null;
  }
  // Midnight there is `next` less the offset at that moment; a second guess settles a day whose
  // offset changes overnight. Where clocks jump at midnight (Santiago, Havana) midnight doesn't
  // exist: take the earliest guess that falls on the next day there, never one still on `day`.
  const first = next - offsetMs(timeZone, next);
  const second = next - offsetMs(timeZone, first);
  const after = [first, second].filter((at) => localDay(timeZone, at) > day).sort((a, b) => a - b);
  return new Date(after[0] ?? Math.max(first, second));
}

const localDay = (timeZone: string, at: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
