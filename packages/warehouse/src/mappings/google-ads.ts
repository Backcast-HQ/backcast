// Google Ads streams into wh (ADR 0002, 0035). Field names follow the Google Ads API's GAQL fields
// in camelCase; costs arrive in micros and are converted exactly, never through a float.
import { decimalString, microsToDecimal } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDaily,
  adDeviceDaily,
  adGroupDaily,
  adDetailActionDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  adSearchShareDaily,
  adSearchTermDaily,
} from "@backcast/db";
import { z } from "zod";
import { multiplyDecimal, scaledRatio } from "../decimal.ts";
import { defineWhMapping, type MapContext } from "../wh.ts";
import { reachMapping } from "./reach.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const micros = z.string().regex(/^\d+$/);
const rate = decimalString.refine((v) => Number(v) >= 0 && Number(v) <= 1, "a rate from 0 to 1");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{0,60}$/);

/**
 * What every level reports. The all-conversions pair arrived with ADR 0035: rows landed in raw
 * before it don't have them and load with them empty.
 */
const core = {
  impressions: count,
  clicks: count,
  /** metrics.cost_micros, as a whole-number string. */
  costMicros: micros,
  /** metrics.conversions and conversions_value: primary conversion actions only, fractional. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** metrics.all_conversions and all_conversions_value: primary and secondary actions. */
  allConversions: decimalString.optional(),
  allConversionsValue: decimalString.optional(),
};

/** TrueView views and Google's quartile rates, shares of impressions. */
const video = {
  videoViews: count.optional(),
  videoP25Rate: rate.optional(),
  videoP50Rate: rate.optional(),
  videoP75Rate: rate.optional(),
  videoP100Rate: rate.optional(),
};

/**
 * The campaign types that can serve video and engagement ads. Google answers 0, not "not
 * reported", for video counts and engagements on every other type, and a 0 would drag down every
 * paired rate (view rate, cost per view), so on those they're null (ADR 0035).
 */
const VIDEO_CHANNELS = new Set(["VIDEO", "DEMAND_GEN", "DISPLAY", "PERFORMANCE_MAX"]);
const servesVideo = (channelType: string | undefined) =>
  channelType !== undefined && VIDEO_CHANNELS.has(channelType);

function coreColumns(row: z.infer<z.ZodObject<typeof core>>) {
  return {
    impressions: row.impressions,
    clicks: row.clicks,
    spend: microsToDecimal(row.costMicros),
    conversions: row.conversions,
    conversionsValue: row.conversionsValue,
    allConversions: row.allConversions ?? null,
    allConversionsValue: row.allConversionsValue ?? null,
  };
}

/**
 * Video views and watch depth, kept only where the campaign serves video. Google's quartiles are
 * shares of impressions; stored times the row's impressions, a quartile over any range divides
 * back to exactly the share Google shows.
 */
function videoColumns(
  row: z.infer<z.ZodObject<typeof video>> & {
    impressions: number;
    channelType?: string | undefined;
  },
) {
  const keep = servesVideo(row.channelType);
  const depth = (r: string | undefined) =>
    keep && r !== undefined ? multiplyDecimal(r, row.impressions) : null;
  return {
    videoViews: keep ? (row.videoViews ?? null) : null,
    videoP25: depth(row.videoP25Rate),
    videoP50: depth(row.videoP50Rate),
    videoP75: depth(row.videoP75Rate),
    videoP100: depth(row.videoP100Rate),
  };
}

const facts = (ctx: MapContext, row: { date: string; campaignId: string; currency: string }) => ({
  workspaceId: ctx.workspaceId,
  connectionId: ctx.connectionId,
  date: row.date,
  campaignId: row.campaignId,
  sourceTz: ctx.sourceTz,
  currency: row.currency,
  runId: ctx.runId,
});

/** campaign_performance_daily: one row per campaign and day (segments.date), keyed [campaignId]. */
export const campaignPerformanceDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  /** campaign.status: ENABLED, PAUSED, REMOVED. */
  campaignStatus: z.string().optional(),
  /** campaign.advertising_channel_type: SEARCH, PERFORMANCE_MAX, SHOPPING and so on. */
  channelType: z.string().optional(),
  ...core,
  viewThroughConversions: count.optional(),
  /** metrics.revenue_micros: revenue from conversions with cart data. Never added to sales. */
  cartRevenueMicros: z
    .string()
    .regex(/^-?\d+$/)
    .optional(),
  engagements: count.optional(),
  ...video,
  /** customer.currency_code */
  currency,
});

/**
 * conversion_action_daily: conversions per campaign, day and conversion action (segments
 * .conversion_action), keyed [campaignId, conversionActionId]. Includes secondary actions, which
 * the campaign totals leave out: filter by category, never sum with the totals.
 */
export const conversionActionDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** The action's resource name, customers/<id>/conversionActions/<id>: stable across renames. */
  conversionActionId: z.string().min(1),
  conversionActionName: z.string(),
  /** segments.conversion_action_category: PURCHASE, ADD_TO_CART, SUBMIT_LEAD_FORM and so on. */
  conversionActionCategory: z.string().regex(/^[A-Z][A-Z_]{0,60}$/),
  /** metrics.all_conversions and all_conversions_value, which include secondary actions. */
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/**
 * ad_group_daily: ad groups and Performance Max asset groups (`adGroupType` ASSET_GROUP) per day,
 * keyed [campaignId, adGroupId]. A re-cut of the campaign rows.
 */
export const adGroupDailyRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  adGroupId: z.string().min(1),
  adGroupName: z.string(),
  adGroupStatus: z.string().optional(),
  adGroupType: code,
  ...core,
  ...video,
  currency,
});

/** ad_daily: ad group ads per day, keyed [campaignId, adGroupId, adId]. */
export const adDailyRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  adStatus: z.string().optional(),
  /** ad_group_ad.ad.type: RESPONSIVE_SEARCH_AD and so on. */
  adType: code,
  /** The first final URL, already without its query string and fragment. */
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  ...core,
  ...video,
  currency,
});

/** device_daily: campaigns per day and device (segments.device), keyed [campaignId, device]. */
export const deviceDailyRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  device: z.enum(["MOBILE", "DESKTOP", "TABLET", "CONNECTED_TV", "OTHER"]),
  ...core,
  videoViews: count.optional(),
  currency,
});

export const googleCampaignPerformance = defineWhMapping({
  provider: "google-ads",
  stream: "campaign_performance_daily",
  table: adCampaignDaily,
  payload: campaignPerformanceDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      ...coreColumns(row),
      viewThroughConversions: row.viewThroughConversions ?? null,
      cartRevenue:
        row.cartRevenueMicros === undefined ? null : microsToDecimal(row.cartRevenueMicros),
      engagements: servesVideo(row.channelType) ? (row.engagements ?? null) : null,
      ...videoColumns(row),
    },
  ],
  dimension: {
    table: adCampaigns,
    key: [adCampaigns.workspaceId, adCampaigns.connectionId, adCampaigns.campaignId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        campaignId: row.campaignId,
        name: row.campaignName,
        status: row.campaignStatus ?? null,
        campaignType: row.channelType ?? null,
      },
    ],
  },
});

export const googleConversionActions = defineWhMapping({
  provider: "google-ads",
  stream: "conversion_action_daily",
  table: adConversionActionDaily,
  payload: conversionActionDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.conversionActionId,
      actionCategory: row.conversionActionCategory,
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: {
    table: adConversionActions,
    key: [
      adConversionActions.workspaceId,
      adConversionActions.connectionId,
      adConversionActions.actionId,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        actionId: row.conversionActionId,
        name: row.conversionActionName,
      },
    ],
  },
});

export const googleAdGroups = defineWhMapping({
  provider: "google-ads",
  stream: "ad_group_daily",
  table: adGroupDaily,
  payload: adGroupDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      ...coreColumns(row),
      ...videoColumns(row),
    },
  ],
  dimension: {
    table: adGroups,
    key: [adGroups.workspaceId, adGroups.connectionId, adGroups.adGroupId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adGroupId,
        campaignId: row.campaignId,
        name: row.adGroupName,
        status: row.adGroupStatus ?? null,
        adGroupType: row.adGroupType,
      },
    ],
  },
});

export const googleAds = defineWhMapping({
  provider: "google-ads",
  stream: "ad_daily",
  table: adDaily,
  payload: adDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: row.adId,
      ...coreColumns(row),
      ...videoColumns(row),
    },
  ],
  dimension: {
    table: ads,
    key: [ads.workspaceId, ads.connectionId, ads.adId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adId: row.adId,
        campaignId: row.campaignId,
        adGroupId: row.adGroupId,
        name: row.adName,
        status: row.adStatus ?? null,
        adType: row.adType,
        finalUrl: row.finalUrl ?? null,
      },
    ],
  },
});

export const googleDevices = defineWhMapping({
  provider: "google-ads",
  stream: "device_daily",
  table: adDeviceDaily,
  payload: deviceDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      device: row.device,
      ...coreColumns(row),
      videoViews: servesVideo(row.channelType) ? (row.videoViews ?? null) : null,
    },
  ],
});

/** keyword_daily: keyword criteria per day, keyed [campaignId, adGroupId, criterionId]. */
export const keywordDailyRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  criterionId: z.string().min(1),
  keywordText: z.string().min(1).max(500),
  /** ad_group_criterion.keyword.match_type: EXACT, PHRASE, BROAD. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  keywordStatus: z.string().optional(),
  ...core,
  currency,
});

/**
 * search_term_daily: search terms per ad group (empty for Performance Max, per campaign) and day,
 * keyed [campaignId, adGroupId, kind, searchTerm, matchType]. Capped: each ad group's day folds
 * its tail into one row of kind "other", "(other)", with no match type.
 */
export const searchTermDailyRow = z
  .object({
    date: z.iso.date(),
    campaignId: z.string().min(1),
    adGroupId: z.string(),
    kind: z.enum(["term", "other"]),
    searchTerm: z.string().min(1).max(1000),
    matchType: z.string().regex(/^([A-Z][A-Z_]{0,30})?$/),
    ...core,
    currency,
  })
  .refine((r) => r.kind === "term" || (r.searchTerm === "(other)" && r.matchType === ""), {
    message: 'the folded tail has search term "(other)" and no match type',
    path: ["searchTerm"],
  });

/**
 * ad_group_action_daily: conversions per ad group, day and conversion action, keyed [campaignId,
 * adGroupId, conversionActionId]. As conversion_action_daily, `conversions` include secondary
 * actions: filter by category, never sum with the totals.
 */
export const adGroupActionDailyRow = conversionActionDaily.extend({
  adGroupId: z.string().min(1),
});

/**
 * search_share_daily: search impression share per campaign (empty adGroupId) and per ad group,
 * per day, keyed [campaignId, adGroupId]. The shares are Google's, over Search network
 * impressions.
 */
export const searchShareDailyRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string(),
  impressions: count,
  searchImpressionShare: rate,
  budgetLostShare: rate,
  rankLostShare: rate,
});

/** The bounds Google sends instead of a share under 10% or over 90%. */
/**
 * The bounds Google sends instead of a value: a search impression share under 10% comes back as
 * 0.0999, and a share lost to budget or rank over 90% as 0.9001.
 */
const SHARE_UNDER_10 = "0.0999";
const LOST_OVER_90 = "0.9001";

export const googleKeywords = defineWhMapping({
  provider: "google-ads",
  stream: "keyword_daily",
  table: adKeywordDaily,
  payload: keywordDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      criterionId: row.criterionId,
      ...coreColumns(row),
    },
  ],
  dimension: {
    table: adKeywords,
    key: [
      adKeywords.workspaceId,
      adKeywords.connectionId,
      adKeywords.adGroupId,
      adKeywords.criterionId,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adGroupId,
        criterionId: row.criterionId,
        campaignId: row.campaignId,
        text: row.keywordText,
        matchType: row.matchType,
        status: row.keywordStatus ?? null,
      },
    ],
  },
});

export const googleSearchTerms = defineWhMapping({
  provider: "google-ads",
  stream: "search_term_daily",
  table: adSearchTermDaily,
  payload: searchTermDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId || null,
      searchTerm: row.searchTerm,
      matchType: row.matchType || null,
      folded: row.kind === "other",
      ...coreColumns(row),
    },
  ],
});

export const googleAdGroupActions = defineWhMapping({
  provider: "google-ads",
  stream: "ad_group_action_daily",
  table: adDetailActionDaily,
  payload: adGroupActionDailyRow,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: null,
      actionId: row.conversionActionId,
      actionCategory: row.conversionActionCategory,
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: {
    table: adConversionActions,
    key: [
      adConversionActions.workspaceId,
      adConversionActions.connectionId,
      adConversionActions.actionId,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        actionId: row.conversionActionId,
        name: row.conversionActionName,
      },
    ],
  },
});

/**
 * Search impression share as the counts behind it, so the share over any range is a ratio of
 * sums (ADR 0035): eligible impressions are impressions over the share, and each lost count is
 * eligible impressions times its share. A row with a share of 0 has no eligible impressions to
 * work out and isn't stored. `capped` marks a day Google sent a bound, not a share.
 */
export const googleSearchShare = defineWhMapping({
  provider: "google-ads",
  stream: "search_share_daily",
  table: adSearchShareDaily,
  payload: searchShareDailyRow,
  map: (row, ctx) =>
    Number(row.searchImpressionShare) === 0
      ? []
      : [
          {
            workspaceId: ctx.workspaceId,
            connectionId: ctx.connectionId,
            date: row.date,
            campaignId: row.campaignId,
            adGroupId: row.adGroupId || null,
            sourceTz: ctx.sourceTz,
            impressions: row.impressions,
            eligibleImpressions: scaledRatio(row.impressions, "1", row.searchImpressionShare),
            lostBudgetImpressions: scaledRatio(
              row.impressions,
              row.budgetLostShare,
              row.searchImpressionShare,
            ),
            lostRankImpressions: scaledRatio(
              row.impressions,
              row.rankLostShare,
              row.searchImpressionShare,
            ),
            capped:
              row.searchImpressionShare === SHARE_UNDER_10 ||
              row.budgetLostShare === LOST_OVER_90 ||
              row.rankLostShare === LOST_OVER_90,
            runId: ctx.runId,
          },
        ],
});

/** reach_weekly and reach_monthly: reach per week and month, campaign and account (ADR 0035). */
export const googleReachWeekly = reachMapping("google-ads", "week");
export const googleReachMonthly = reachMapping("google-ads", "month");
