// Meta Ads streams into wh (ADR 0002, 0035). Field names follow the Marketing API's Insights fields in
// camelCase. Meta has no single conversions field, so campaign rows carry none (null, not zero);
// conversions come from the actions breakdown, classified into Google's category names.
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adDeviceDaily,
  adGroupDaily,
  adGroups,
  ads,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";
import { reachMapping } from "./reach.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/**
 * Video counts (ADR 0035): the `video_view` action (3-second plays), 2-second plays, ThruPlays and
 * plays to 25%, 50%, 75% and 100%. Rows landed before them load with them empty.
 */
const video = {
  videoViews: count.optional(),
  videoViews2s: count.optional(),
  videoThruplays: count.optional(),
  videoP25: count.optional(),
  videoP50: count.optional(),
  videoP75: count.optional(),
  videoP100: count.optional(),
};

function videoColumns(row: z.infer<z.ZodObject<typeof video>>) {
  const depth = (n: number | undefined) => (n === undefined ? null : String(n));
  return {
    videoViews: row.videoViews ?? null,
    videoViews2s: row.videoViews2s ?? null,
    videoThruplays: row.videoThruplays ?? null,
    videoP25: depth(row.videoP25),
    videoP50: depth(row.videoP50),
    videoP75: depth(row.videoP75),
    videoP100: depth(row.videoP100),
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

const DEVICES = ["MOBILE", "DESKTOP", "TABLET", "CONNECTED_TV", "OTHER"] as const;

/** campaign_insights_daily: Insights at campaign level, time_increment 1, keyed [campaignId]. */
export const campaignInsightsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  /** campaign.objective: OUTCOME_SALES, OUTCOME_TRAFFIC and so on. */
  objective: z.string().optional(),
  impressions: count,
  /** clicks (all clicks), as Insights reports them. */
  clicks: count,
  /** spend, in the ad account's currency, as Meta's decimal string. */
  spend: decimalString,
  ...video,
  currency,
});

/**
 * campaign_actions_daily: Insights `actions` and `action_values` per campaign, day and action
 * type, keyed [campaignId, actionType]. Attribution follows the ad account's setting.
 */
export const campaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** The action_type: omni_purchase, omni_add_to_cart, lead, offsite_conversion.fb_pixel_purchase. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/**
 * Meta reports one conversion under several overlapping action types: a pixel purchase appears as
 * `purchase`, `omni_purchase` and `offsite_conversion.fb_pixel_purchase` at once. So exactly one
 * type per category is counted, Meta's deduplicated total across web, app and offline (the `omni_`
 * types, and `lead` for leads), in Google's ConversionActionCategory names. Every other type is
 * kept as DEFAULT: stored, filterable, never counted as a purchase.
 */
const COUNTED_ACTIONS: Readonly<Record<string, string>> = {
  omni_purchase: "PURCHASE",
  omni_add_to_cart: "ADD_TO_CART",
  omni_initiated_checkout: "BEGIN_CHECKOUT",
  omni_complete_registration: "SIGNUP",
  omni_view_content: "PAGE_VIEW",
  lead: "SUBMIT_LEAD_FORM",
};

export function metaActionCategory(actionType: string): string {
  return Object.hasOwn(COUNTED_ACTIONS, actionType)
    ? (COUNTED_ACTIONS[actionType] ?? "DEFAULT")
    : "DEFAULT";
}

export const metaCampaignInsights = defineWhMapping({
  provider: "meta-ads",
  stream: "campaign_insights_daily",
  table: adCampaignDaily,
  payload: campaignInsightsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      conversions: null,
      conversionsValue: null,
      ...videoColumns(row),
      runId: ctx.runId,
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
        campaignType: row.objective ?? null,
      },
    ],
  },
});

export const metaCampaignActions = defineWhMapping({
  provider: "meta-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: campaignActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      actionId: row.actionType,
      actionCategory: metaActionCategory(row.actionType),
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
      runId: ctx.runId,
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
        actionId: row.actionType,
        name: row.actionType,
      },
    ],
  },
});

/** ad_set_insights_daily: Insights at ad set level, keyed [campaignId, adSetId]. */
export const adSetInsightsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSetId: z.string().min(1),
  adSetName: z.string(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  ...video,
  currency,
});

/**
 * ad_insights_daily: Insights at ad level, keyed [campaignId, adSetId, adId], with each ad's
 * format and landing page from its creative.
 */
export const adInsightsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSetId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  adStatus: z.string().optional(),
  /** CAROUSEL, COLLECTION, DYNAMIC, VIDEO, IMAGE or OTHER, read off the creative. */
  adType: z.enum(["CAROUSEL", "COLLECTION", "DYNAMIC", "VIDEO", "IMAGE", "OTHER"]).optional(),
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  ...video,
  currency,
});

/** device_insights_daily: campaign Insights by impression_device, keyed [campaignId, device]. */
export const deviceInsightsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Meta's impression_device in Google's segments.device names. */
  device: z.enum(DEVICES),
  impressions: count,
  clicks: count,
  spend: decimalString,
  /** The `video_view` action; absent where the campaign served no video. */
  videoViews: count.optional(),
  currency,
});

/** ad_actions_daily: each ad's actions per day, keyed [campaignId, adSetId, adId, actionType]. */
export const adActionsDaily = campaignActionsDaily.extend({
  adSetId: z.string().min(1),
  adId: z.string().min(1),
});

/** device_actions_daily: campaign actions by device, keyed [campaignId, device, actionType]. */
export const deviceActionsDaily = campaignActionsDaily.extend({ device: z.enum(DEVICES) });

const delivery = (row: { impressions: number; clicks: number; spend: string }) => ({
  impressions: row.impressions,
  clicks: row.clicks,
  spend: row.spend,
  // Meta has no single conversions field: conversions come from the actions.
  conversions: null,
  conversionsValue: null,
});

const actionNames = {
  table: adConversionActions,
  key: [
    adConversionActions.workspaceId,
    adConversionActions.connectionId,
    adConversionActions.actionId,
  ],
  map: (row: { actionType: string }, ctx: MapContext) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      actionId: row.actionType,
      name: row.actionType,
    },
  ],
};

export const metaAdSets = defineWhMapping({
  provider: "meta-ads",
  stream: "ad_set_insights_daily",
  table: adGroupDaily,
  payload: adSetInsightsDaily,
  map: (row, ctx) => [
    { ...facts(ctx, row), adGroupId: row.adSetId, ...delivery(row), ...videoColumns(row) },
  ],
  dimension: {
    table: adGroups,
    key: [adGroups.workspaceId, adGroups.connectionId, adGroups.adGroupId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adSetId,
        campaignId: row.campaignId,
        name: row.adSetName,
      },
    ],
  },
});

export const metaAds = defineWhMapping({
  provider: "meta-ads",
  stream: "ad_insights_daily",
  table: adDaily,
  payload: adInsightsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adSetId,
      adId: row.adId,
      ...delivery(row),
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
        adGroupId: row.adSetId,
        name: row.adName,
        status: row.adStatus ?? null,
        adType: row.adType ?? null,
        finalUrl: row.finalUrl ?? null,
      },
    ],
  },
});

export const metaDevices = defineWhMapping({
  provider: "meta-ads",
  stream: "device_insights_daily",
  table: adDeviceDaily,
  payload: deviceInsightsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      device: row.device,
      ...delivery(row),
      videoViews: row.videoViews ?? null,
    },
  ],
});

export const metaAdActions = defineWhMapping({
  provider: "meta-ads",
  stream: "ad_actions_daily",
  table: adDetailActionDaily,
  payload: adActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adSetId,
      adId: row.adId,
      actionId: row.actionType,
      actionCategory: metaActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionNames,
});

export const metaDeviceActions = defineWhMapping({
  provider: "meta-ads",
  stream: "device_actions_daily",
  table: adDeviceActionDaily,
  payload: deviceActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      device: row.device,
      actionId: row.actionType,
      actionCategory: metaActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionNames,
});
/** reach_weekly and reach_monthly: Meta's reach per week and month, campaign and account. */
export const metaReachWeekly = reachMapping("meta-ads", "week");
export const metaReachMonthly = reachMapping("meta-ads", "month");
