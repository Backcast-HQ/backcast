// Reach at LinkedIn's own period (ADR 0035): members reached in a Monday-to-Sunday week or a
// calendar month, in UTC as LinkedIn reports, per campaign and for the whole account, with the
// same period's impressions. `approximateMemberReach` is read over each period with
// `timeGranularity=ALL`, never added up from days.

import { addDays, daysBetween, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import { urnId } from "./client.ts";

export type ReachPeriod = "week" | "month";

export const reachRow = z.object({
  /** The period's first day in UTC: a Monday, or the 1st. */
  date: z.iso.date(),
  /** Empty for the whole account: a key column can't be left out. */
  campaignId: z.union([z.literal(""), z.string().regex(/^\d+$/)]),
  reach: z.int().nonnegative(),
  impressions: z.int().nonnegative(),
});
export type ReachRow = z.infer<typeof reachRow>;

export const REACH_FIELDS = ["dateRange", "pivotValues", "approximateMemberReach", "impressions"];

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

const day = z.object({ year: z.int(), month: z.int(), day: z.int() });
const reachElement = z
  .object({
    pivotValues: z.array(z.string()).min(1),
    dateRange: z.object({ start: day, end: day.optional() }).optional(),
    approximateMemberReach: z.number().nonnegative().optional(),
    impressions: z.int().nonnegative().optional(),
  })
  .loose();

const iso = (d: z.infer<typeof day>) =>
  `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

/**
 * One reach element for `span` as a row; null when it holds no reach for exactly that span. With
 * `timeGranularity=ALL`, LinkedIn rounds a range that starts more than six months back out to
 * whole months, so an old week comes back as its month: that's no week's reach, and is left out
 * rather than stored as the week's.
 */
export function toReachRow(
  raw: unknown,
  level: "campaign" | "account",
  span: DateWindow,
): ReachRow | null {
  const e = reachElement.parse(raw);
  if (e.approximateMemberReach === undefined) return null;
  if (e.dateRange && iso(e.dateRange.start) !== span.from) return null;
  if (e.dateRange?.end && iso(e.dateRange.end) !== span.to) return null;
  const campaignId =
    level === "campaign"
      ? urnId(e.pivotValues.find((v) => v.startsWith("urn:li:sponsoredCampaign:")))
      : "";
  if (campaignId === null) throw new Error("LinkedIn campaign reach has no campaign");
  return reachRow.parse({
    date: span.from,
    campaignId,
    // Approximate, as LinkedIn says; a whole count of members.
    reach: Math.round(e.approximateMemberReach),
    impressions: e.impressions ?? 0,
  });
}
