// The Meta Ads connector: campaign insights and the actions they drove, per day, in the ad
// account's own time zone and currency, read from the Marketing API's Insights edge.

import {
  AccessDeniedError,
  type ConnectorContext,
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
import {
  AD_NODE_FIELDS,
  type AdActionsRow,
  adActionsRow,
  type AdRow,
  adRow,
  type AdSetRow,
  adSetRow,
  type CampaignRow,
  campaignRow,
  type Creative,
  DELIVERY_MEASURES,
  type DeviceActionsRow,
  deviceActionsRow,
  type DeviceRow,
  deviceRow,
  toAdActionsRows,
  toAdRow,
  toAdSetRow,
  toCampaignRow,
  toCreative,
  toDeviceActionsRows,
  toDeviceRows,
  VIDEO_FIELDS,
} from "./detail.ts";
import { readInsights } from "./insights.ts";
import {
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignInsightsRow,
  toCampaignActionsRows,
} from "./rows.ts";

export { metaError, readUsage, UsageGuard } from "./client.ts";
export { PAGE_SIZES, readInsights } from "./insights.ts";
export { toCampaignActionsRows, toCampaignInsightsRow } from "./rows.ts";
export {
  addDecimal,
  deviceOf,
  landingPage,
  toAdActionsRows,
  toAdRow,
  toAdSetRow,
  toCampaignRow,
  toCreative,
  toDeviceActionsRows,
  toDeviceRows,
} from "./detail.ts";
export type {
  AdActionsRow,
  AdRow,
  AdSetRow,
  CampaignActionsRow,
  CampaignInsightsRow,
  CampaignRow,
  Credentials,
  DeviceActionsRow,
  DeviceRow,
};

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

/**
 * Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 28 days, so it
 * is revised as the totals are at four Insights calls a day per stream.
 */
const DETAIL_EVERY_HOURS = 6;

/** Ads whose creatives one `ads` edge call reads. */
const ADS_PER_CALL = 50;

const ACTION_FIELDS = "actions,action_values,conversions,conversion_values";

function insightParams(
  fields: string,
  window: { from: string; to: string },
  level: "campaign" | "adset" | "ad" = "campaign",
  breakdowns?: string,
) {
  return {
    level,
    fields,
    // One row per day; without it Meta folds the window into one row.
    time_increment: "1",
    time_range: JSON.stringify({ since: window.from, until: window.to }),
    // Count conversions under each ad set's own attribution setting, as Ads Manager does.
    use_unified_attribution_setting: "true",
    ...(breakdowns ? { breakdowns } : {}),
  };
}

type Ctx = ConnectorContext<Config, Credentials>;

/** One Insights report over the configured ad account. */
function insights(ctx: Ctx, params: Record<string, string>): Promise<unknown[]> {
  const account = ctx.config.adAccountId;
  return readInsights(ctx, new UsageGuard(account), account, params);
}

/**
 * The creatives of the ads that delivered, from the `ads` edge, 50 a call. An ad Meta won't
 * return (deleted for good) just has no format or landing page.
 */
async function creatives(ctx: Ctx, adIds: readonly string[]): Promise<Map<string, Creative>> {
  const out = new Map<string, Creative>();
  const guard = new UsageGuard(ctx.config.adAccountId);
  for (let i = 0; i < adIds.length; i += ADS_PER_CALL) {
    const batch = adIds.slice(i, i + ADS_PER_CALL);
    let body: unknown;
    try {
      body = await graph(ctx, guard, "", { ids: batch.join(","), fields: AD_NODE_FIELDS });
    } catch (error) {
      if (!(error instanceof PermanentError)) throw error;
      ctx.log("meta ad creatives skipped", { ads: batch.length });
      continue;
    }
    for (const node of Object.values(z.record(z.string(), z.unknown()).parse(body))) {
      const id = z.object({ id: z.string() }).safeParse(node);
      if (id.success) out.set(id.data.id, toCreative(node));
    }
  }
  return out;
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
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignRow,
      key: ["campaignId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          insightParams(
            [
              "campaign_id,campaign_name,objective,impressions,clicks,spend,account_currency",
              ...VIDEO_FIELDS,
            ].join(","),
            window,
          ),
        );
        const rows = records.map(toCampaignRow);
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
    defineStream<Config, Credentials, AdSetRow>({
      name: "ad_set_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: adSetRow,
      key: ["campaignId", "adSetId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const fields = [
          "campaign_id,adset_id,adset_name,impressions,clicks,spend,account_currency",
          ...VIDEO_FIELDS,
        ].join(",");
        const rows = (await insights(ctx, insightParams(fields, window, "adset"))).map(toAdSetRow);
        ctx.log("meta ad sets read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdRow>({
      name: "ad_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: adRow,
      key: ["campaignId", "adSetId", "adId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const fields = [
          "campaign_id,adset_id,ad_id,ad_name,impressions,clicks,spend,account_currency",
          ...VIDEO_FIELDS,
        ].join(",");
        const records = await insights(ctx, insightParams(fields, window, "ad"));
        const ids = [
          ...new Set(records.map((r) => z.object({ ad_id: z.string().min(1) }).parse(r).ad_id)),
        ];
        const found = await creatives(ctx, ids);
        const rows = records.map((r) => toAdRow(r, found));
        ctx.log("meta ads read", { window, rows: rows.length, creatives: found.size });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, DeviceRow>({
      name: "device_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: deviceRow,
      key: ["campaignId", "device"],
      measures: ["impressions", "clicks", "spend", "videoViews"],
      async read(ctx, { window }) {
        const params = insightParams(
          "campaign_id,impressions,clicks,spend,actions,account_currency",
          window,
          "campaign",
          "impression_device",
        );
        const rows = toDeviceRows(await insights(ctx, params));
        ctx.log("meta devices read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdActionsRow>({
      name: "ad_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: adActionsRow,
      key: ["campaignId", "adSetId", "adId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const params = insightParams(
          `campaign_id,adset_id,ad_id,${ACTION_FIELDS},account_currency`,
          window,
          "ad",
        );
        const rows = (await insights(ctx, params)).flatMap(toAdActionsRows);
        ctx.log("meta ad actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, DeviceActionsRow>({
      name: "device_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: deviceActionsRow,
      key: ["campaignId", "device", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const params = insightParams(
          `campaign_id,${ACTION_FIELDS},account_currency`,
          window,
          "campaign",
          "impression_device",
        );
        const rows = toDeviceActionsRows(await insights(ctx, params));
        ctx.log("meta device actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
