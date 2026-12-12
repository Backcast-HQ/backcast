// TikTok Ads streams into wh (ADR 0002), into the same ad tables as Google and Meta. Field names
// follow the connector's rows. TikTok has no single conversions field that means one thing across
// ad groups, so campaign rows carry none (null, not zero), as Meta's don't; conversions come from
// the actions stream, classified into Google's category names. Video plays, likes, comments,
// shares and follows load as the ad engagement counts (ADR 0023); TikTok has no engagement total,
// so that stays null. Watch-depth counts (2s, 6s, 100%) load too (ADR 0035).
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
} from "@backcast/db";
import { z } from "zod";
import { reachMapping } from "./reach.ts";
import { defineWhMapping } from "../wh.ts";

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
  /** video_watched_2s, video_watched_6s and video_views_p100: watch depth (ADR 0035). */
  videoWatched2s: count.optional(),
  videoWatched6s: count.optional(),
  videoViewsP100: count.optional(),
});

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
      videoViews: row.videoPlays ?? null,
      likes: row.likes ?? null,
      comments: row.comments ?? null,
      shares: row.shares ?? null,
      follows: row.follows ?? null,
      engagements: null,
      videoViews2s: row.videoWatched2s ?? null,
      videoViews6s: row.videoWatched6s ?? null,
      videoP100: row.videoViewsP100 === undefined ? null : String(row.videoViewsP100),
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

/** reach_weekly and reach_monthly: reach per week and month, campaign and account (ADR 0035). */
export const tiktokReachWeekly = reachMapping("tiktok-ads", "week");
export const tiktokReachMonthly = reachMapping("tiktok-ads", "month");
