// Reach at Google's own period (ADR 0035): unique users per campaign over a Monday-to-Sunday week
// or a calendar month, with the same period's impressions, queried per period with no date
// segment so Google counts each person once. Google measures people only on some campaign types
// (display, video, Demand Gen, app); a campaign of any other type has no reach row, which is no
// data, never 0. Google gives no deduplicated reach for the whole account, so there's no account
// row rather than a sum of campaigns.

import { addDays, daysBetween, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import { countOf, text } from "./rows.ts";

export type ReachPeriod = "week" | "month";

export const reachRow = z.object({
  /** The period's first day: a Monday, or the 1st, in the account's zone. */
  date: z.iso.date(),
  campaignId: z.string().regex(/^\d+$/),
  reach: z.int().nonnegative(),
  impressions: z.int().nonnegative(),
});
export type ReachRow = z.infer<typeof reachRow>;

/** The campaign types Google reports unique users on. */
export const REACH_CHANNELS: ReadonlySet<string> = new Set([
  "DISPLAY",
  "VIDEO",
  "DEMAND_GEN",
  "DISCOVERY",
  "MULTI_CHANNEL",
]);

function periodEnd(start: string, period: ReachPeriod): string {
  if (period === "week") return addDays(start, 6);
  const [y, m] = start.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return addDays(next, -1);
}

/** The periods a window covers, each cut at the window's end (the current one is to date). */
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

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One period's query. `segments.date` filters but isn't selected, so each campaign is one row
 * over the whole period: unique users can't be summed from days. Google allows unique users over
 * at most 92 days, which a month never passes.
 */
export function reachQuery(span: DateWindow): string {
  if (!DATE.test(span.from) || !DATE.test(span.to)) {
    throw new Error(`Not a date window: ${span.from}..${span.to}`);
  }
  return [
    "SELECT campaign.id, campaign.advertising_channel_type, metrics.unique_users,",
    "metrics.impressions FROM campaign",
    `WHERE segments.date BETWEEN '${span.from}' AND '${span.to}' AND metrics.impressions > 0`,
  ].join(" ");
}

/** One result row for the period starting `start`; null where Google measures no reach. */
export function toReachRow(result: unknown, start: string): ReachRow | null {
  if (!REACH_CHANNELS.has(text(result, "campaign.advertising_channel_type"))) return null;
  if (text(result, "metrics.unique_users") === "") return null;
  return reachRow.parse({
    date: start,
    campaignId: text(result, "campaign.id"),
    reach: countOf(result, "metrics.unique_users"),
    impressions: countOf(result, "metrics.impressions"),
  });
}
