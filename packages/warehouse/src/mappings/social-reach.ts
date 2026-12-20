// Organic reach at the platform's own periods into wh.social_reach (ADR 0046): each stream lands one
// period, a row per account dated on the period's last day. A row is stored as the platform
// reported it and never summed with another's, across periods, days or accounts (ADR 0002).
import { socialReach } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type WhPeriod } from "../wh.ts";

/** reach_* rows, keyed [accountId]: the people one account reached over the period ending `date`. */
export const socialReachRow = z.object({
  /** The period's last day, in the platform's zone. */
  date: z.iso.date(),
  accountId: z.string().regex(/^\d{1,100}$/),
  reach: z.int().nonnegative(),
});
export type SocialReachRow = z.infer<typeof socialReachRow>;

const LAST_DAY = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

/**
 * The mapping for one provider's reach stream of one period. Account ids are digits (Meta's)
 * unless the provider's are another shape: a TikTok account's `open_id` (ADR 0050).
 */
export function socialReachMapping(
  provider: string,
  stream: string,
  period: WhPeriod,
  accountId: z.ZodType<string> = socialReachRow.shape.accountId,
) {
  const row = socialReachRow.extend({ accountId });
  return defineWhMapping({
    provider,
    stream,
    table: socialReach,
    period,
    // A month row is dated on the month's last day; anything else is a connector bug.
    payload:
      period === "month"
        ? row.refine((r) => r.date === LAST_DAY(r.date), {
            message: "a month's reach is dated on its last day",
            path: ["date"],
          })
        : row,
    map: (row: SocialReachRow, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        accountId: row.accountId,
        period,
        date: row.date,
        sourceTz: ctx.sourceTz,
        reach: row.reach,
        runId: ctx.runId,
      },
    ],
  });
}
