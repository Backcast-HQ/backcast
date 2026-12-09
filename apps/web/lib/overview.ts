// The Overview's choices, read from the URL so a view can be shared and works without JavaScript:
// which complete days to show, what to compare them with, and which metric to chart.
import type { BusinessType } from "@backcast/db";
import type { MetricDirection } from "@backcast/semantic";

/**
 * The tiles each kind of business starts from, in order. All are catalog keys; labels, units and
 * directions come from the catalog.
 */
export const OVERVIEW_TILES = {
  online_store: ["revenue", "orders", "aov", "sessions", "spend", "roas", "cost_per_order", "ctr"],
  lead_generation: [
    "leads",
    "cost_per_lead",
    "sessions",
    "spend",
    "clicks",
    "ctr",
    "organic_sessions",
    "search_clicks",
  ],
  both: ["revenue", "orders", "roas", "leads", "cost_per_lead", "sessions", "spend", "ctr"],
} as const satisfies Record<BusinessType, readonly string[]>;

/** Every metric a tile can show, so a shared link to one still charts it. */
export const OVERVIEW_METRICS = [...new Set(Object.values(OVERVIEW_TILES).flat())];
export type OverviewMetric = (typeof OVERVIEW_TILES)[BusinessType][number];

/** The tiles for a kind of business. */
export function overviewTiles(type: BusinessType): readonly OverviewMetric[] {
  return OVERVIEW_TILES[type];
}

export const RANGES = {
  "last-7": "Last 7 days",
  "last-28": "Last 28 days",
  "last-90": "Last 90 days",
  "last-month": "Last month",
  "last-12-months": "Last 12 months",
} as const;
export type RangeKey = keyof typeof RANGES;
/** Agencies report by the month, and a whole month is always complete. */
export const DEFAULT_RANGE: RangeKey = "last-month";

export const COMPARES = {
  previous_period: "Previous period",
  previous_year: "Same days last year",
  none: "No comparison",
} as const;
export type CompareKey = keyof typeof COMPARES;

export interface OverviewView {
  range: RangeKey;
  compare: CompareKey;
  /** The charted metric, if the URL named one of the tiles. */
  metric: OverviewMetric | null;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isKey = <T extends object>(obj: T, v: string | undefined): v is Extract<keyof T, string> =>
  v !== undefined && Object.hasOwn(obj, v);

/** The view the URL asks for; anything unknown falls back to the default. */
export function parseView(params: Record<string, string | string[] | undefined>): OverviewView {
  const range = first(params.range);
  const compare = first(params.compare);
  const metric = first(params.metric);
  return {
    range: isKey(RANGES, range) ? range : DEFAULT_RANGE,
    compare: isKey(COMPARES, compare) ? compare : "previous_period",
    metric: OVERVIEW_METRICS.find((m) => m === metric) ?? null,
  };
}

/** The query string for a view, leaving defaults out. */
export function viewQuery(view: OverviewView): string {
  const q = new URLSearchParams();
  if (view.range !== DEFAULT_RANGE) q.set("range", view.range);
  if (view.compare !== "previous_period") q.set("compare", view.compare);
  if (view.metric) q.set("metric", view.metric);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Today's date, YYYY-MM-DD, in a time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => toDay(toMs(day) + n * DAY_MS);
const monthStart = (day: string, back: number) => {
  const d = new Date(toMs(day));
  return toDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
};

/**
 * The complete days a range covers, given today in the brand's zone: every range ends by
 * yesterday, the last day that has finished.
 */
export function rangeDays(range: RangeKey, today: string): { from: string; to: string } {
  const yesterday = addDays(today, -1);
  switch (range) {
    case "last-7":
      return { from: addDays(yesterday, -6), to: yesterday };
    case "last-28":
      return { from: addDays(yesterday, -27), to: yesterday };
    case "last-90":
      return { from: addDays(yesterday, -89), to: yesterday };
    case "last-month":
      return { from: monthStart(today, 1), to: addDays(monthStart(today, 0), -1) };
    case "last-12-months":
      return { from: monthStart(today, 12), to: addDays(monthStart(today, 0), -1) };
  }
}

/** Days for short ranges, weeks for long ones, so a phone-width chart stays readable. */
export function chartGranularity(from: string, to: string): "day" | "week" {
  return (toMs(to) - toMs(from)) / DAY_MS + 1 <= 92 ? "day" : "week";
}

export type ChangeTone = "better" | "worse" | "same" | "neutral";

/** Whether a change is good news, given which way the metric should go; neutral says neither. */
export function changeTone(change: number, direction: MetricDirection): ChangeTone {
  if (Math.abs(change) < 0.0005) return "same";
  if (direction === "neutral") return "neutral";
  return change > 0 === (direction === "up") ? "better" : "worse";
}

/** "Nov 1 – 30, 2026"-style text for a span of days, in a locale. */
export function formatDays(from: string, to: string, locale?: string): string {
  const fmt = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return fmt.formatRange(new Date(toMs(from)), new Date(toMs(to)));
}

/** A short axis label for a day. */
export function formatDay(day: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(new Date(toMs(day)));
}
