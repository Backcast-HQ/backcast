// The Meta Ads connector: campaign insights and the actions they drove, per day, in the ad
// account's own time zone and currency, read from the Marketing API's Insights edge.

import {
  AccessDeniedError,
  defineConnector,
  defineStream,
  PermanentError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type Credentials,
  credentialsSchema,
  graph,
  graphPages,
  UsageGuard,
} from "./client.ts";
import { readInsights } from "./insights.ts";
import {
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignInsightsRow,
  campaignInsightsRow,
  toCampaignActionsRows,
  toCampaignInsightsRow,
} from "./rows.ts";

export { metaError, readUsage, UsageGuard } from "./client.ts";
export { PAGE_SIZES, readInsights } from "./insights.ts";
export { toCampaignActionsRows, toCampaignInsightsRow } from "./rows.ts";
export type { CampaignActionsRow, CampaignInsightsRow, Credentials };

export const configSchema = z.object({
  /** The ad account, as Meta's `act_` id. */
  adAccountId: z.string().regex(/^act_\d+$/, "an ad account id such as act_1234567890"),
});
export type Config = z.infer<typeof configSchema>;

const account = z.object({
  account_id: z.string(),
  name: z.string().optional(),
  currency: z.string().optional(),
  timezone_name: z.string().optional(),
  business: z.object({ id: z.string() }).optional(),
});

const ACCOUNT_FIELDS = "account_id,name,currency,timezone_name,business{id}";

/**
 * Meta keeps attributing conversions to past days for up to 28 days (its longest click window),
 * so the whole 28 days are re-read once a day and the last 3 on every other run.
 */
const RESTATEMENT_DAYS = 28;
const QUICK_DAYS = 3;

function insightParams(fields: string, window: { from: string; to: string }) {
  return {
    level: "campaign",
    fields,
    // One row per day; without it Meta folds the window into one row.
    time_increment: "1",
    time_range: JSON.stringify({ since: window.from, until: window.to }),
    // Count conversions under each ad set's own attribution setting, as Ads Manager does.
    use_unified_attribution_setting: "true",
  };
}

function info(a: z.infer<typeof account>) {
  return {
    id: `act_${a.account_id}`,
    name: a.name || `Meta ad account ${a.account_id}`,
    timeZone: a.timezone_name || null,
    currency: a.currency || null,
    ...(a.business ? { parentId: a.business.id } : {}),
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "meta-ads",
  name: "Meta Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Meta hasn't announced v26.0's end yet; it lists each version's date as it sets it.
    sunsetsOn: null,
    docsUrl: "https://developers.facebook.com/docs/graph-api/changelog/versions",
  },
  configSchema,
  credentialsSchema,
  // Meta's budgets are the app's and each ad account's, shared by every connection.
  rateLimit: { concurrency: 2, sharedBy: "app" },

  async identityKey(ctx) {
    const me = z
      .object({ id: z.string().min(1) })
      .parse(await graph(ctx, new UsageGuard(null), "me", { fields: "id" }));
    return me.id;
  },

  async listAccounts(ctx) {
    const items = await graphPages(ctx, new UsageGuard(null), "me/adaccounts", {
      fields: ACCOUNT_FIELDS,
      limit: "200",
    });
    return items.map((item) => info(account.parse(item)));
  },

  async describeAccount(ctx) {
    const a = account.parse(
      await graph(ctx, new UsageGuard(ctx.config.adAccountId), ctx.config.adAccountId, {
        fields: ACCOUNT_FIELDS,
      }),
    );
    return info(a);
  },

  async check(ctx) {
    try {
      await graph(ctx, new UsageGuard(ctx.config.adAccountId), ctx.config.adAccountId, {
        fields: "account_id",
      });
      return { ok: true };
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof PermanentError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    defineStream<Config, Credentials, CampaignInsightsRow>({
      name: "campaign_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignInsightsRow,
      key: ["campaignId"],
      measures: ["impressions", "clicks", "spend"],
      async read(ctx, { window }) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          insightParams(
            "campaign_id,campaign_name,objective,impressions,clicks,spend,account_currency",
            window,
          ),
        );
        const rows = records.map(toCampaignInsightsRow);
        ctx.log("meta campaign insights read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          insightParams(
            "campaign_id,actions,action_values,conversions,conversion_values,account_currency",
            window,
          ),
        );
        const rows = records.flatMap(toCampaignActionsRows);
        ctx.log("meta campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
