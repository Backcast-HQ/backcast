// Semrush's answers as stream rows. Every value is data, never instructions: a keyword, tag, URL or
// domain is carried as text and never acted on. A figure Semrush doesn't give is null, never 0.

import { addDays, type DateString } from "@backcast/connectors-sdk";
import { z } from "zod";

export interface DomainMonthRow {
  date: DateString;
  domain: string;
  market: string;
  role: "own" | "competitor";
  organicKeywords: number | null;
  organicTraffic: number | null;
  organicTrafficCost: string | null;
  paidKeywords: number | null;
  paidTraffic: number | null;
  paidTrafficCost: string | null;
}

export interface BacklinksMonthRow {
  date: DateString;
  domain: string;
  role: "own" | "competitor";
  backlinks: number | null;
  referringDomains: number | null;
  authorityScore: number | null;
}

export interface KeywordDayRow {
  date: DateString;
  trackingId: string;
  keyword: string;
  tags: string[];
  searchVolume: number | null;
  position: number | null;
  visibility: string | null;
  estimatedTraffic: string | null;
  landingUrl: string | null;
}

/** A string without its trailing zeros, by a loop rather than a pattern. */
function trimZeros(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === "0") end--;
  return s.slice(0, end);
}

/** A whole number from Semrush's text, or null where it gave none (empty, `-`, `n/a`). */
export function wholeNumber(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (t === "" || t.length > 18) return null;
  for (const ch of t) if (ch < "0" || ch > "9") return null;
  return Number(t);
}

/** A non-negative exact decimal string from Semrush's text, or null where it gave none. */
export function decimalText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (t === "" || t.length > 30) return null;
  const dot = t.indexOf(".");
  const whole = dot === -1 ? t : t.slice(0, dot);
  const fraction = dot === -1 ? "" : t.slice(dot + 1);
  const digits = (s: string) => [...s].every((ch) => ch >= "0" && ch <= "9");
  if (whole === "" || !digits(whole) || !digits(fraction) || (dot !== -1 && fraction === "")) {
    return null;
  }
  const trimmed = trimZeros(fraction);
  return trimmed === "" ? whole : `${whole}.${trimmed}`;
}

/** A JSON float as an exact decimal string to six places, or null when it isn't a non-negative number. */
export function floatDecimal(value: unknown): string | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  const fixed = n.toFixed(6);
  const [whole = "0", fraction = ""] = fixed.split(".");
  const trimmed = trimZeros(fraction);
  return trimmed === "" ? whole : `${whole}.${trimmed}`;
}

/** `20181215` as `2018-12-15`, or null when it isn't a day. */
export function compactDay(value: string): DateString | null {
  if (value.length !== 8) return null;
  for (const ch of value) if (ch < "0" || ch > "9") return null;
  const day = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
}

/** A day as Semrush's `YYYYMMDD`. */
export const compact = (day: DateString): string => day.split("-").join("");

/** The 1st of the month a day falls in. */
export const monthOf = (day: DateString): DateString => `${day.slice(0, 7)}-01`;

/** The last day of the month starting on `first`. */
export function monthEnd(first: DateString): DateString {
  const d = new Date(`${first}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/** Whole months from the month of `from` to the month of `to`, counting both. */
export function monthsSpanned(from: DateString, to: DateString): number {
  const [fy, fm] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

/**
 * The months a window writes: those starting inside it whose last day it reaches, so a month still
 * in progress is never written (ADR 0022: complete periods only).
 */
export function completeMonths(window: { from: DateString; to: DateString }): Set<DateString> {
  const out = new Set<DateString>();
  for (let first = monthOf(window.from); first <= window.to; first = addDays(monthEnd(first), 1)) {
    if (first >= window.from && monthEnd(first) <= window.to) out.add(first);
  }
  return out;
}

/** domain_rank_history's lines, by the header names Semrush writes. */
export function domainMonths(
  lines: readonly Record<string, string>[],
  opts: { domain: string; market: string; role: "own" | "competitor"; months: Set<DateString> },
): DomainMonthRow[] {
  const out = new Map<DateString, DomainMonthRow>();
  for (const line of lines) {
    const day = compactDay(line.Date ?? "");
    if (day === null) continue;
    const date = monthOf(day);
    if (!opts.months.has(date) || out.has(date)) continue;
    out.set(date, {
      date,
      domain: opts.domain,
      market: opts.market,
      role: opts.role,
      organicKeywords: wholeNumber(line["Organic Keywords"]),
      organicTraffic: wholeNumber(line["Organic Traffic"]),
      organicTrafficCost: decimalText(line["Organic Cost"]),
      paidKeywords: wholeNumber(line["Adwords Keywords"]),
      paidTraffic: wholeNumber(line["Adwords Traffic"]),
      paidTrafficCost: decimalText(line["Adwords Cost"]),
    });
  }
  return [...out.values()];
}

/**
 * backlinks_historical's lines: each month's latest point, the profile as of that month. Semrush
 * dates them as Unix seconds, newest first.
 */
export function backlinkMonths(
  lines: readonly Record<string, string>[],
  opts: { domain: string; role: "own" | "competitor"; months: Set<DateString> },
): BacklinksMonthRow[] {
  const latest = new Map<DateString, { day: DateString; row: BacklinksMonthRow }>();
  for (const line of lines) {
    const seconds = wholeNumber(line.date);
    if (seconds === null) continue;
    const day = new Date(seconds * 1000).toISOString().slice(0, 10);
    const date = monthOf(day);
    if (!opts.months.has(date)) continue;
    const seen = latest.get(date);
    if (seen && seen.day >= day) continue;
    const score = wholeNumber(line.score ?? line.ascore);
    latest.set(date, {
      day,
      row: {
        date,
        domain: opts.domain,
        role: opts.role,
        backlinks: wholeNumber(line.backlinks_num),
        referringDomains: wholeNumber(line.domains_num),
        authorityScore: score !== null && score <= 100 ? score : null,
      },
    });
  }
  return [...latest.values()].map((v) => v.row);
}

/** The oldest day a history page reaches, by its lines' dates. */
export function oldestDay(
  lines: readonly Record<string, string>[],
  report: "domain" | "backlinks",
): DateString | null {
  let oldest: DateString | null = null;
  for (const line of lines) {
    const day =
      report === "domain"
        ? compactDay(line.Date ?? "")
        : ((s) => (s === null ? null : new Date(s * 1000).toISOString().slice(0, 10)))(
            wholeNumber(line.date),
          );
    if (day !== null && (oldest === null || day < oldest)) oldest = day;
  }
  return oldest;
}

// Position Tracking's organic positions report. Its maps are keyed by date (YYYYMMDD) and then by
// the URL mask tracked; read with the campaign's own target, each holds one mask.
const byMask = z.record(z.string(), z.unknown());
const byDate = z.record(z.string(), z.unknown());
export const positionsPage = z
  .object({
    total: z.union([z.number(), z.string()]).optional(),
    data: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
  })
  .loose();

const keywordEntry = z
  .object({
    Ph: z.string(),
    Tg: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
    Nq: z.union([z.string(), z.number()]).nullish(),
    Dt: byDate.optional(),
    Vi: byDate.optional(),
    Tr: byDate.optional(),
    Lu: byDate.optional(),
  })
  .loose();

/** The one value a date's map holds for the campaign's target. */
function maskValue(entry: unknown): unknown {
  const parsed = byMask.safeParse(entry);
  if (!parsed.success) return undefined;
  const values = Object.values(parsed.data);
  return values[0];
}

/** A position 1 to 100, or null outside the top 100 (Semrush writes 0, `-` or nothing). */
function position(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

function tagsOf(value: unknown): string[] {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.values(value)
      : [];
  return [...new Set(list.filter((t): t is string => typeof t === "string" && t.trim() !== ""))]
    .map((t) => t.slice(0, 200))
    .slice(0, 100);
}

/**
 * One page of the organic positions report as rows: each keyword on each day Semrush checked it
 * (the days its `Dt` lists) inside the window.
 */
export function keywordDays(
  body: unknown,
  opts: { trackingId: string; from: DateString; to: DateString },
): { rows: KeywordDayRow[]; keywords: number } {
  const page = positionsPage.parse(body);
  const entries = Array.isArray(page.data) ? page.data : Object.values(page.data ?? {});
  const rows: KeywordDayRow[] = [];
  let keywords = 0;
  for (const raw of entries) {
    const entry = keywordEntry.safeParse(raw);
    if (!entry.success) continue;
    const e = entry.data;
    const keyword = e.Ph.trim().slice(0, 500);
    if (keyword === "") continue;
    keywords++;
    const tags = tagsOf(e.Tg);
    const searchVolume = wholeNumber(typeof e.Nq === "number" ? e.Nq : (e.Nq ?? null));
    for (const [compactDate, positions] of Object.entries(e.Dt ?? {})) {
      const date = compactDay(compactDate);
      if (date === null || date < opts.from || date > opts.to) continue;
      const url = maskValue(e.Lu?.[compactDate]);
      rows.push({
        date,
        trackingId: opts.trackingId,
        keyword,
        tags,
        searchVolume,
        position: position(maskValue(positions)),
        visibility: floatDecimal(maskValue(e.Vi?.[compactDate])),
        estimatedTraffic: floatDecimal(maskValue(e.Tr?.[compactDate])),
        landingUrl: typeof url === "string" && url !== "" ? url.slice(0, 2000) : null,
      });
    }
  }
  return { rows, keywords };
}
