// TikTok Ads streams into wh (ADR 0002), into the same ad tables as Google and Meta. Field names
// follow the connector's rows. TikTok has no single conversions field that means one thing across
// ad groups, so campaign rows carry none (null, not zero), as Meta's don't; conversions come from
// the actions stream, classified into Google's category names. Video plays, likes, comments,
// shares and follows load as the ad engagement counts (ADR 0023); TikTok has no engagement total,
// so that stays null. Watch-depth counts (2s, 6s, 25% to 100%) load too, and ad groups, ads and
// conversions by ad (ADR 0035).
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDaily,
  adDetailActionDaily,
  adGroupDaily,
  adGroups,
  ads,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";
import { reachMapping } from "./reach.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** campaign_report_daily: the campaign-level daily report, keyed [campaignId]. */
export const tiktokCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when TikTok can't resolve it (a deleted campaign). */
  campaignName: z.string(),
  /** objective_type: CONVERSIONS, TRAFFIC, LEAD_GENERATION and so on. */
  objective: z.string().optional(),
  impressions: count,
  clicks: count,
  /** spend, in the advertiser's currency, as TikTok's decimal string. */
  spend: decimalString,
  currency,
  /** video_play_actions. Optional: rows landed before ADR 0023 may lack the counts. */
  videoPlays: count.optional(),
  likes: count.optional(),
  comments: count.optional(),
  shares: count.optional(),
  follows: count.optional(),
  /** video_watched_2s, video_watched_6s and video_views_p25 to p100: watch depth (ADR 0035). */
  videoWatched2s: count.optional(),
  videoWatched6s: count.optional(),
  videoViewsP25: count.optional(),
  videoViewsP50: count.optional(),
  videoViewsP75: count.optional(),
  videoViewsP100: count.optional(),
});

/** Video plays and watch depth, as every level reports them; rows landed before lack some. */
const video = {
  videoPlays: count.optional(),
  videoWatched2s: count.optional(),
  videoWatched6s: count.optional(),
  videoViewsP25: count.optional(),
  videoViewsP50: count.optional(),
  videoViewsP75: count.optional(),
  videoViewsP100: count.optional(),
};

function videoColumns(row: z.infer<z.ZodObject<typeof video>>) {
  const depth = (n: number | undefined) => (n === undefined ? null : String(n));
  return {
    videoViews: row.videoPlays ?? null,
    videoViews2s: row.videoWatched2s ?? null,
    videoViews6s: row.videoWatched6s ?? null,
    videoP25: depth(row.videoViewsP25),
    videoP50: depth(row.videoViewsP50),
    videoP75: depth(row.videoViewsP75),
    videoP100: depth(row.videoViewsP100),
  };
}

/** campaign_actions_daily: conversions per campaign, day and type, keyed [campaignId, actionType]. */
export const tiktokCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** complete_payment (website purchases) or conversion (each ad group's optimization event). */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/**
 * Website purchases count as purchases. `conversion` is whatever event each ad group optimizes
 * for, which overlaps purchases where an ad group optimizes for them, so it stays DEFAULT: stored,
 * filterable, never counted as a purchase.
 */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  complete_payment: { category: "PURCHASE", name: "Purchases (website)" },
  conversion: { category: "DEFAULT", name: "Conversions (optimization events)" },
};

export function tiktokActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name as TikTok Ads Manager words it; the type code for one we don't know. */
export function tiktokActionName(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.name ?? actionType)
    : actionType;
}

export const tiktokCampaignReport = defineWhMapping({
  provider: "tiktok-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: tiktokCampaignReportDaily,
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
      likes: row.likes ?? null,
      comments: row.comments ?? null,
      shares: row.shares ?? null,
      follows: row.follows ?? null,
      engagements: null,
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
        // A deleted campaign's name comes back blank: its id names it rather than nothing.
        name: row.campaignName || `TikTok campaign ${row.campaignId}`,
        campaignType: row.objective ?? null,
      },
    ],
  },
});

export const tiktokCampaignActions = defineWhMapping({
  provider: "tiktok-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: tiktokCampaignActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      actionId: row.actionType,
      actionCategory: tiktokActionCategory(row.actionType),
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
        name: tiktokActionName(row.actionType),
      },
    ],
  },
});

/** ad_group_report_daily: the ad group report, keyed [campaignId, adGroupId]. */
export const tiktokAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  /** Empty when TikTok can't resolve it (a deleted ad group). */
  adGroupName: z.string(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  ...video,
  currency,
});

/** ad_report_daily: the ad report, keyed [campaignId, adGroupId, adId], with ad/get's details. */
export const tiktokAdReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  adStatus: z.string().optional(),
  /** ad_format: SINGLE_VIDEO, SINGLE_IMAGE, CAROUSEL_ADS and so on. */
  adType: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,60}$/)
    .optional(),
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

/** ad_actions_daily: conversions per ad, keyed [campaignId, adGroupId, adId, actionType]. */
export const tiktokAdActionsDaily = tiktokCampaignActionsDaily.extend({
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
});

/**
 * Ad formats that carry no video. TikTok answers 0, not "doesn't apply", for some of them, and a
 * 0 would drag down every video rate (ADR 0035), so their video columns stay null.
 */
const STILL_FORMATS = new Set(["SINGLE_IMAGE", "CAROUSEL_ADS", "CATALOG_CAROUSEL"]);

const facts = (ctx: MapContext, row: { date: string; campaignId: string; currency: string }) => ({
  workspaceId: ctx.workspaceId,
  connectionId: ctx.connectionId,
  date: row.date,
  campaignId: row.campaignId,
  sourceTz: ctx.sourceTz,
  currency: row.currency,
  runId: ctx.runId,
});

const delivery = (row: { impressions: number; clicks: number; spend: string }) => ({
  impressions: row.impressions,
  clicks: row.clicks,
  spend: row.spend,
  conversions: null,
  conversionsValue: null,
});

export const tiktokAdGroups = defineWhMapping({
  provider: "tiktok-ads",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: tiktokAdGroupReportDaily,
  map: (row, ctx) => [
    { ...facts(ctx, row), adGroupId: row.adGroupId, ...delivery(row), ...videoColumns(row) },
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
        name: row.adGroupName || `TikTok ad group ${row.adGroupId}`,
      },
    ],
  },
});

export const tiktokAds = defineWhMapping({
  provider: "tiktok-ads",
  stream: "ad_report_daily",
  table: adDaily,
  payload: tiktokAdReportDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: row.adId,
      ...delivery(row),
      ...videoColumns(row.adType && STILL_FORMATS.has(row.adType) ? {} : row),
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
        adType: row.adType ?? null,
        finalUrl: row.finalUrl ?? null,
      },
    ],
  },
});

export const tiktokAdActions = defineWhMapping({
  provider: "tiktok-ads",
  stream: "ad_actions_daily",
  table: adDetailActionDaily,
  payload: tiktokAdActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: row.adId,
      actionId: row.actionType,
      actionCategory: tiktokActionCategory(row.actionType),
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
        actionId: row.actionType,
        name: tiktokActionName(row.actionType),
      },
    ],
  },
});

/** reach_weekly and reach_monthly: reach per week and month, campaign and account (ADR 0035). */
export const tiktokReachWeekly = reachMapping("tiktok-ads", "week");
export const tiktokReachMonthly = reachMapping("tiktok-ads", "month");
