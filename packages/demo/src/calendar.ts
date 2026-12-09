// The demo year and its shape: weekly rhythm, a winter-leaning season (it's a coffee roaster),
// promotions, the holidays and Black Friday / Cyber Monday. Dates are YYYY-MM-DD reporting days.

export const DEMO_FROM = "2025-12-01";
export const DEMO_TO = "2026-11-30";

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function eachDay(from = DEMO_FROM, to = DEMO_TO): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

/** Monday first. */
const WEEKDAY = [1.05, 1.0, 1.0, 0.98, 0.95, 0.85, 0.9];

/** Promotions: one-day or short sales with their lift. */
const PROMOS: Record<string, number> = {
  "2026-02-12": 1.5, // Valentine's gift sets
  "2026-02-13": 1.4,
  "2026-05-08": 1.6, // Mother's Day
  "2026-05-09": 1.4,
  "2026-07-15": 1.7, // Summer sale
  "2026-07-16": 1.4,
  "2026-09-29": 1.5, // National Coffee Day
};

/** Black Friday through Cyber Monday, for both years in range. */
const PEAK: Record<string, number> = {
  "2025-11-28": 2.8,
  "2025-11-29": 2.1,
  "2025-11-30": 2.0,
  "2025-12-01": 2.6,
  "2026-11-23": 1.3,
  "2026-11-24": 1.4,
  "2026-11-25": 1.6,
  "2026-11-26": 1.5, // Thanksgiving
  "2026-11-27": 2.8, // Black Friday
  "2026-11-28": 2.1,
  "2026-11-29": 2.0,
  "2026-11-30": 2.6, // Cyber Monday
};

export function isPromoDay(date: string): boolean {
  return date in PROMOS || date in PEAK;
}

/** Demand on a day relative to an ordinary weekday in an average month. */
export function demand(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const weekday = WEEKDAY[(d.getUTCDay() + 6) % 7] ?? 1;
  const dayOfYear = Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000);
  const season = 1 + 0.12 * Math.cos((2 * Math.PI * (dayOfYear - 15)) / 365);
  const month = d.getUTCMonth();
  const dom = d.getUTCDate();
  const holidays = month === 11 && dom <= 20 ? 1.3 : 1;
  const january = month === 0 && dom <= 20 ? 0.8 : 1;
  return weekday * season * holidays * january * (PROMOS[date] ?? 1) * (PEAK[date] ?? 1);
}

// Building a formatter is slow; keep one per time zone.
const wallClocks = new Map<string, Intl.DateTimeFormat>();
const calendars = new Map<string, Intl.DateTimeFormat>();

function cached(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  make: () => Intl.DateTimeFormat,
): Intl.DateTimeFormat {
  let f = cache.get(timeZone);
  if (!f) cache.set(timeZone, (f = make()));
  return f;
}

/** Milliseconds a time zone is ahead of UTC at an instant. */
function offsetMs(instant: number, timeZone: string): number {
  const format = cached(
    wallClocks,
    timeZone,
    () =>
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
  );
  const parts = format.formatToParts(new Date(instant));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return asUtc - instant;
}

/** The UTC instant of a local wall-clock time in `timeZone`, handling daylight saving. */
export function zonedTimeToUtc(date: string, minuteOfDay: number, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  const first = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(first, timeZone));
}

/** The local calendar date of an instant in `timeZone`. */
export function localDate(instant: Date, timeZone: string): string {
  return cached(calendars, timeZone, () => new Intl.DateTimeFormat("en-CA", { timeZone })).format(
    instant,
  );
}
