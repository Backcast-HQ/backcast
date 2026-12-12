// Reach at TikTok's own period (ADR 0035): people reached in a Monday-to-Sunday week or a calendar
// month, per campaign and for the whole advertiser, with the same period's impressions. TikTok
// gives reach for a date range when the report has no day dimension, so each period is its own
// request; reach is never added up from days.

import { addDays, daysBetween, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";

export type ReachPeriod = "week" | "month";

export const reachRow = z.object({
  /** The period's first day: a Monday, or the 1st, in the advertiser's zone. */
  date: z.iso.date(),
  /** Empty for the whole advertiser: a key column can't be left out. */
  campaignId: z.union([z.literal(""), z.string().regex(/^\d+$/)]),
  reach: z.int().nonnegative(),
  impressions: z.int().nonnegative(),
});
export type ReachRow = z.infer<typeof reachRow>;

/** The last day of the period starting on `start`. */
function periodEnd(start: string, period: ReachPeriod): string {
  if (period === "week") return addDays(start, 6);
  const [y, m] = start.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return addDays(next, -1);
}

/**
 * The periods a window covers, each cut at the window's end: the window starts on a period's
 * first day (the SDK aligns it), so every span is a whole period but the current one, which
 * holds reach to date.
 */
export function periodSpans(window: DateWindow, period: ReachPeriod): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = periodEnd(from, period);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(end, 1);
  }
  return out;
}

const metric = z.union([z.string(), z.number()]).nullable().optional();
const reachRecord = z.object({
  // TikTok's ids run to 19 digits, past what a JS number holds exactly: only strings are taken.
  dimensions: z.object({ campaign_id: z.string().min(1).optional() }).loose(),
  metrics: z.object({ reach: metric, impressions: metric }).loose(),
});

/** A whole count, or null for TikTok's "-", blanks and nulls: no data, never 0. */
function countOf(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === "" || text === "-") return null;
  if (!/^\d+$/.test(text)) throw new Error(`TikTok ${field} is not a count: ${text}`);
  return Number(text);
}

/**
 * One reach record for the period starting `start`; null when it carries no reach or had no
 * delivery. Without a day dimension TikTok can list an entity that delivered nothing in the
 * range, with 0s: that's no data for the period, not reach of 0.
 */
export function toReachRow(
  record: unknown,
  level: "campaign" | "advertiser",
  start: string,
): ReachRow | null {
  const r = reachRecord.parse(record);
  const reach = countOf(r.metrics.reach, "reach");
  const impressions = countOf(r.metrics.impressions, "impressions");
  if (reach === null || !impressions) return null;
  const campaignId = level === "campaign" ? (r.dimensions.campaign_id ?? "") : "";
  if (level === "campaign" && !campaignId) throw new Error("TikTok campaign reach has no campaign");
  return reachRow.parse({ date: start, campaignId, reach, impressions });
}
