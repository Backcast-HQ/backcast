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
  adGroups,
  ads,
} from "@backcast/db";
import { z } from "zod";
import { multiplyDecimal } from "../decimal.ts";
import { defineWhMapping, type MapContext } from "../wh.ts";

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
