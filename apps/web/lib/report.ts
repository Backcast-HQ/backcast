// The monthly report's choices, read from the URL so a report can be linked and printed: which
// complete month, and whether internal targets show. Pure, so it's tested without a database.
import { formatChange, relativeChange } from "@backcast/ui";

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A month's first and last day: "2026-11" is Nov 1 – 30. */
export function monthSpan(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: day(Date.UTC(y, m - 1, 1)), to: day(Date.UTC(y, m, 0)) };
}

/** The month before, and the same month a year before. */
export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return day(Date.UTC(y, m - 2, 1)).slice(0, 7);
}
export function monthLastYear(month: string): string {
  const [y, m] = month.split("-") as [string, string];
  return `${Number(y) - 1}-${m}`;
}

/** The last month that has finished, given today in the brand's zone. */
export function lastCompleteMonth(today: string): string {
  return previousMonth(today.slice(0, 7));
}

/** The complete months offered, latest first. */
export function recentMonths(today: string, count = 12): string[] {
  const out: string[] = [];
  let m = lastCompleteMonth(today);
  for (let i = 0; i < count; i++) {
    out.push(m);
    m = previousMonth(m);
  }
  return out;
}

export interface ReportView {
  month: string;
  /** Internal targets show too, marked Internal. Off by default: a report goes outside the team. */
  internal: boolean;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The view the URL asks for. A month that isn't complete yet falls back to the last that is. */
export function parseReportView(
  params: Record<string, string | string[] | undefined>,
  today: string,
): ReportView {
  const month = first(params.month);
  const latest = lastCompleteMonth(today);
  return {
    month: month && MONTH.test(month) && month <= latest ? month : latest,
    internal: first(params.internal) === "1",
  };
}

/** "Nov 2026": short enough for a table heading on a phone. */
export function shortMonth(month: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  }).format(new Date(Date.parse(`${month}-01T00:00:00Z`) + DAY_MS / 2));
}

/** "November 2026". */
export function monthLabel(month: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.parse(`${month}-01T00:00:00Z`) + DAY_MS / 2));
}

/** A change in words, never sign or color alone: "up 12%", "down 3.5%", "no change", or "–". */
export function describeChange(
  value: string | null | undefined,
  then: string | null | undefined,
  locale?: string,
): string {
  const c = relativeChange(value ?? null, then ?? null);
  if (c === null) return "–";
  if (Math.abs(c) < 0.0005) return "no change";
  return `${c > 0 ? "up" : "down"} ${formatChange(c, locale)}`;
}
