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

const count = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]);
const reachRecord = z.object({
  dimensions: z.object({ campaign_id: z.union([z.string(), z.number()]).optional() }).loose(),
  metrics: z.object({ reach: count.optional(), impressions: count.optional() }).loose(),
});

/** One reach record for the period starting `start`; null when it carries no reach. */
export function toReachRow(
  record: unknown,
  level: "campaign" | "advertiser",
  start: string,
): ReachRow | null {
  const r = reachRecord.parse(record);
  if (r.metrics.reach === undefined) return null;
  const campaignId = level === "campaign" ? String(r.dimensions.campaign_id ?? "") : "";
  if (level === "campaign" && !campaignId) throw new Error("TikTok campaign reach has no campaign");
  return reachRow.parse({
    date: start,
    campaignId,
    reach: Number(r.metrics.reach),
    impressions: Number(r.metrics.impressions ?? 0),
  });
}
