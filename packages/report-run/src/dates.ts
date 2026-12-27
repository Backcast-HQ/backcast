// Days as a report counts and writes them: today in the brand's zone, and spans in words. Pure and
// dependency-free, so client components can use it.

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Today's date, YYYY-MM-DD, in a time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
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
