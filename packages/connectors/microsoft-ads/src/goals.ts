// Conversion goals' categories. No report column carries a goal's category (Purchase, Submit lead
// form and so on), so it's read from Campaign Management's GetConversionGoalsByIds
// (https://learn.microsoft.com/en-us/advertising/campaign-management-service/getconversiongoalsbyids).

import { PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { type CallContext, longId, postJson } from "./client.ts";
import type { ReportAccount } from "./report.ts";

export const CAMPAIGN_API = "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13";

/** GetConversionGoalsByIds takes at most 100 ids a call. */
const GOALS_PER_CALL = 100;

/**
 * Every goal type, which the call requires beside the ids. A flags value: sent comma-separated, as
 * the REST service writes flags; Microsoft's REST pages don't show the encoding.
 */
export const GOAL_TYPES =
  "Url, Duration, PagesViewedPerVisit, Event, AppInstall, OfflineConversion, InStoreTransaction";

const goals = z.object({
  ConversionGoals: z
    .array(z.object({ Id: longId, GoalCategory: z.string().nullish() }).nullable())
    .nullish(),
});

/**
 * Each goal's Microsoft category, by goal id. A goal Microsoft doesn't return (deleted, say) has
 * none. When the call itself is refused, the categories are left out rather than failing the
 * conversions: every goal then stays DEFAULT, and a brand still picks its purchases by name.
 */
export async function goalCategories(
  ctx: CallContext & { log: (message: string, fields?: Record<string, unknown>) => void },
  account: ReportAccount,
  goalIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(goalIds)];
  for (let i = 0; i < ids.length; i += GOALS_PER_CALL) {
    let body: unknown;
    try {
      body = await postJson(
        ctx,
        `${CAMPAIGN_API}/ConversionGoals/QueryByIds`,
        {
          ConversionGoalIds: ids.slice(i, i + GOALS_PER_CALL),
          ConversionGoalTypes: GOAL_TYPES,
          ReturnAdditionalFields: null,
        },
        account,
      );
    } catch (error) {
      if (!(error instanceof PermanentError)) throw error;
      ctx.log("microsoft-ads goal categories unavailable", { reason: error.message });
      return out;
    }
    for (const goal of goals.parse(body).ConversionGoals ?? []) {
      if (goal?.GoalCategory) out.set(goal.Id, goal.GoalCategory);
    }
  }
  return out;
}
