// Report date ranges (ADR 0019). Days are YYYY-MM-DD strings with arithmetic at UTC midnight, so
// neither the server's zone nor a DST change can move a boundary. "Today" is the brand's, passed in.
// Every preset ends yesterday at the latest: today is still being written by the platforms.

export const RANGE_PRESETS = [
  "last_7_days",
  "last_28_days",
  "last_30_days",
  "last_90_days",
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "year_to_date",
  "last_12_months",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const RANGE_LABELS: Record<RangePreset, string> = {
  last_7_days: "Last 7 days",
  last_28_days: "Last 28 days",
  last_30_days: "Last 30 days",
  last_90_days: "Last 90 days",
  this_month: "This month",
  last_month: "Last month",
  this_quarter: "This quarter",
  last_quarter: "Last quarter",
  year_to_date: "Year to date",
  last_12_months: "Last 12 months",
};

export interface DayRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => toDay(toMs(day) + n * DAY_MS);
/** Days from `from` through `to`, both counted. */
export const daysIn = (r: DayRange) => Math.round((toMs(r.to) - toMs(r.from)) / DAY_MS) + 1;

const ym = (day: string) => [Number(day.slice(0, 4)), Number(day.slice(5, 7))] as const;
/** The first day of the month `months` away from `day`'s month. */
const monthStart = (day: string, months = 0) => {
  const [y, m] = ym(day);
  return toDay(Date.UTC(y, m - 1 + months, 1));
};

export function isRangePreset(value: unknown): value is RangePreset {
  return typeof value === "string" && (RANGE_PRESETS as readonly string[]).includes(value);
}

/** The days a preset covers, given today in the brand's reporting zone. */
export function resolvePreset(preset: RangePreset, today: string): DayRange {
  const yesterday = addDays(today, -1);
  const last = (n: number) => ({ from: addDays(yesterday, -(n - 1)), to: yesterday });
  const quarterStart = (day: string) => {
    const [, m] = ym(day);
    return monthStart(day, -((m - 1) % 3));
  };
  switch (preset) {
    case "last_7_days":
      return last(7);
    case "last_28_days":
      return last(28);
    case "last_30_days":
      return last(30);
    case "last_90_days":
      return last(90);
    case "this_month":
      return { from: monthStart(yesterday), to: yesterday };
    case "last_month":
      return { from: monthStart(today, -1), to: addDays(monthStart(today), -1) };
    case "this_quarter":
      return { from: quarterStart(yesterday), to: yesterday };
    case "last_quarter": {
      const start = quarterStart(today);
      return { from: monthStart(start, -3), to: addDays(start, -1) };
    }
    case "year_to_date":
      return { from: `${yesterday.slice(0, 4)}-01-01`, to: yesterday };
    case "last_12_months":
      return { from: monthStart(today, -12), to: addDays(monthStart(today), -1) };
  }
}

/**
 * The granularity `auto` picks for a range: days up to a month, weeks up to about six months,
 * months after that, so a chart has between a handful and a few dozen points.
 */
export function autoGranularity(range: DayRange): "day" | "week" | "month" {
  const days = daysIn(range);
  if (days <= 31) return "day";
  if (days <= 182) return "week";
  return "month";
}
