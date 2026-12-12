// Reach at the platform's own period into wh.ad_reach (ADR 0035): every platform's reach streams
// land the same row, a week or a month per campaign or for the whole account. A period's reach is
// stored as the platform reported it and never summed with another's.
import { adReach } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();

/** reach_weekly and reach_monthly rows, keyed [campaignId]. */
export const reachPeriodRow = z.object({
  /** The period's first day: a Monday, or the 1st. */
  date: z.iso.date(),
  /** The platform's campaign id; empty for the whole account. */
  campaignId: z.string(),
  reach: count,
  impressions: count,
});
export type ReachPeriodRow = z.infer<typeof reachPeriodRow>;

/** The mapping for one provider's reach stream of one period. */
export function reachMapping(provider: string, period: "week" | "month") {
  return defineWhMapping({
    provider,
    stream: period === "week" ? "reach_weekly" : "reach_monthly",
    table: adReach,
    period,
    payload: reachPeriodRow,
    map: (row: ReachPeriodRow, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        period,
        date: row.date,
        campaignId: row.campaignId || null,
        sourceTz: ctx.sourceTz,
        reach: row.reach,
        impressions: row.impressions,
        runId: ctx.runId,
      },
    ],
  });
}
