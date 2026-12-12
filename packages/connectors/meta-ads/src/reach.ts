// Reach at Meta's own period (ADR 0035): people reached in a Monday-to-Sunday week or a calendar
// month, per campaign and for the whole account, with the same period's impressions. Reach counts
// people, so it's read per period and never added up from days.

import { z } from "zod";

export type ReachPeriod = "week" | "month";

export const reachRow = z.object({
  /** The period's first day: a Monday, or the 1st, in the account's zone. */
  date: z.iso.date(),
  /** Empty for the whole account: a key column can't be left out. */
  campaignId: z.union([z.literal(""), z.string().regex(/^\d+$/)]),
  reach: z.int().nonnegative(),
  impressions: z.int().nonnegative(),
});
export type ReachRow = z.infer<typeof reachRow>;

/** The Insights request for one level's reach over a window that starts on a period's first day. */
export function reachParams(
  level: "campaign" | "account",
  period: ReachPeriod,
  window: { from: string; to: string },
): Record<string, string> {
  return {
    level,
    fields: level === "campaign" ? "campaign_id,reach,impressions" : "reach,impressions",
    // Seven-day buckets from a Monday are Monday-to-Sunday weeks; the last holds reach to date.
    time_increment: period === "week" ? "7" : "monthly",
    time_range: JSON.stringify({ since: window.from, until: window.to }),
  };
}

const reachRecord = z.object({
  date_start: z.iso.date(),
  date_stop: z.iso.date().optional(),
  campaign_id: z.string().optional(),
  reach: z.string().regex(/^\d+$/).optional(),
  impressions: z.string().regex(/^\d+$/).optional(),
});

/** Monday, as an ISO day of the week, in UTC (the date has no zone of its own). */
const isMonday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() === 1;

/**
 * One reach record as a row. A record with no reach is no data and is left out. A record that
 * doesn't start on its period's first day means the request wasn't aligned, which would store a
 * number that isn't that period's, so it fails the read.
 */
export function toReachRow(
  record: unknown,
  level: "campaign" | "account",
  period: ReachPeriod,
): ReachRow | null {
  const r = reachRecord.parse(record);
  if (r.reach === undefined) return null;
  const aligned = period === "week" ? isMonday(r.date_start) : r.date_start.endsWith("-01");
  if (!aligned) {
    throw new Error(`Meta ${period} reach starts on ${r.date_start}, not a period's first day`);
  }
  if (level === "campaign" && !r.campaign_id)
    throw new Error("Meta campaign reach has no campaign");
  return reachRow.parse({
    date: r.date_start,
    campaignId: level === "campaign" ? r.campaign_id : "",
    reach: Number(r.reach),
    impressions: Number(r.impressions ?? "0"),
  });
}
