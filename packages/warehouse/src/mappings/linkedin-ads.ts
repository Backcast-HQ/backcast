// LinkedIn Ads streams into wh (ADR 0002), into the same ad tables as Google, Meta and TikTok.
// Field names follow the connector's rows. Campaign rows carry no conversions (null, not zero):
// conversions come from the actions stream, classified into Google's category names. Video views,
// likes, comments, shares, follows and LinkedIn's own engagement total load as the ad engagement
// counts (ADR 0023). Creatives load into the ad tables with no ad group, LinkedIn having none
// (ADR 0035).
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDaily,
  adDetailActionDaily,
  ads,
} from "@backcast/db";
import { z } from "zod";
import { reachMapping } from "./reach.ts";
import { defineWhMapping } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** campaign_report_daily: adAnalytics by campaign and day (UTC), keyed [campaignId]. */
export const linkedinCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when the campaign is in no campaign list (deleted). */
  campaignName: z.string(),
  /** objectiveType: BRAND_AWARENESS, WEBSITE_VISIT, LEAD_GENERATION and so on. */
  objective: z.string().optional(),
  /** The campaign group's name; absent on rows landed before it was read. */
  campaignGroup: z.string().optional(),
  impressions: count,
  /** Chargeable clicks: Campaign Manager's "Clicks". */
  clicks: count,
  /** costInLocalCurrency, in the ad account's currency, as LinkedIn's decimal string. */
  spend: decimalString,
  currency,
  /** landingPageClicks: clicks through to the advertiser's page (ADR 0035's link clicks). */
  landingPageClicks: count.optional(),
  videoViews: count.optional(),
  likes: count.optional(),
  comments: count.optional(),
  shares: count.optional(),
  follows: count.optional(),
  /** totalEngagements: Campaign Manager's "Engagements". */
  engagements: count.optional(),
  /** Plays to 25%, 50%, 75% and the end; absent on rows landed before they were read. */
  videoP25: count.optional(),
  videoP50: count.optional(),
  videoP75: count.optional(),
  videoP100: count.optional(),
});

/** creative_report_daily: adAnalytics by campaign, creative and day, keyed [campaignId, creativeId]. */
export const linkedinCreativeReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  creativeId: z.string().min(1),
  creativeName: z.string().min(1),
  adStatus: z.string().optional(),
  /** SINGLE_IMAGE, VIDEO, CAROUSEL, TEXT_AD, SPOTLIGHT or OTHER. */
  adType: z.string().optional(),
  finalUrl: z.string().max(2000).optional(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency,
  videoViews: count,
  videoP25: count,
  videoP50: count,
  videoP75: count,
  videoP100: count,
});

/** creative_actions_daily: conversions per creative, day and type. */
export const linkedinCreativeActionsDaily = linkedinCampaignActionsDailyShape().extend({
  creativeId: z.string().min(1),
});

interface VideoCounts {
  videoViews?: number | undefined;
  videoP25?: number | undefined;
  videoP50?: number | undefined;
  videoP75?: number | undefined;
  videoP100?: number | undefined;
}

/**
 * How far views played. LinkedIn sends zeros for a campaign or creative that showed no video, so a
 * row with no plays at all keeps the depths null (ADR 0035): no video, not video nobody watched. A
 * video creative keeps its zeros: video nobody watched.
 */
function videoDepth(row: VideoCounts, isVideo = false) {
  const depths = [row.videoP25, row.videoP50, row.videoP75, row.videoP100];
  const played = isVideo || (row.videoViews ?? 0) > 0 || depths.some((d) => (d ?? 0) > 0);
  const at = (d: number | undefined) => (played && d !== undefined ? String(d) : null);
  return {
    videoP25: at(row.videoP25),
    videoP50: at(row.videoP50),
    videoP75: at(row.videoP75),
    videoP100: at(row.videoP100),
  };
}

/** campaign_actions_daily: conversions per campaign, day and type, keyed [campaignId, actionType]. */
function linkedinCampaignActionsDailyShape() {
  return z.object({
    date: z.iso.date(),
    campaignId: z.string().min(1),
    /** external_website_conversions or one_click_leads. */
    actionType: z.string().min(1),
    conversions: decimalString,
    conversionsValue: decimalString,
    currency,
  });
}
export const linkedinCampaignActionsDaily = linkedinCampaignActionsDailyShape();

/**
 * Lead Gen Form submissions are leads. Website conversions sum every Insight Tag conversion the
 * campaign tracks, purchases, sign-ups and downloads alike, so they stay DEFAULT: stored,
 * filterable, never counted as a purchase.
 */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  external_website_conversions: { category: "DEFAULT", name: "Website conversions (Insight Tag)" },
  one_click_leads: { category: "SUBMIT_LEAD_FORM", name: "Leads (Lead Gen Forms)" },
};

export function linkedinActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name as Campaign Manager words it; the type code for one we don't know. */
export function linkedinActionName(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.name ?? actionType)
    : actionType;
}

export const linkedinCampaignReport = defineWhMapping({
  provider: "linkedin-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: linkedinCampaignReportDaily,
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
      videoViews: row.videoViews ?? null,
      likes: row.likes ?? null,
      comments: row.comments ?? null,
      shares: row.shares ?? null,
      follows: row.follows ?? null,
      engagements: row.engagements ?? null,
      linkClicks: row.landingPageClicks ?? null,
      ...videoDepth(row),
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
        // A deleted campaign has no name to read: its id names it rather than nothing.
        name: row.campaignName || `LinkedIn campaign ${row.campaignId}`,
        campaignType: row.objective ?? null,
        campaignGroup: row.campaignGroup ?? null,
      },
    ],
  },
});

export const linkedinCampaignActions = defineWhMapping({
  provider: "linkedin-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: linkedinCampaignActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      actionId: row.actionType,
      actionCategory: linkedinActionCategory(row.actionType),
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
        name: linkedinActionName(row.actionType),
      },
    ],
  },
});

export const linkedinCreativeReport = defineWhMapping({
  provider: "linkedin-ads",
  stream: "creative_report_daily",
  table: adDaily,
  payload: linkedinCreativeReportDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      adGroupId: null,
      adId: row.creativeId,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      // Conversions per creative come from creative_actions_daily.
      conversions: null,
      conversionsValue: null,
      allConversions: null,
      allConversionsValue: null,
      // Views as LinkedIn counts them, as the campaign rows have them.
      videoViews: row.videoViews,
      ...videoDepth(row, row.adType === "VIDEO"),
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: ads,
    key: [ads.workspaceId, ads.connectionId, ads.adId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adId: row.creativeId,
        campaignId: row.campaignId,
        adGroupId: null,
        name: row.creativeName,
        status: row.adStatus ?? null,
        adType: row.adType ?? null,
        finalUrl: row.finalUrl ?? null,
      },
    ],
  },
});

export const linkedinCreativeActions = defineWhMapping({
  provider: "linkedin-ads",
  stream: "creative_actions_daily",
  table: adDetailActionDaily,
  payload: linkedinCreativeActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      adGroupId: null,
      adId: row.creativeId,
      actionId: row.actionType,
      actionCategory: linkedinActionCategory(row.actionType),
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
      runId: ctx.runId,
    },
  ],
});

/** reach_weekly and reach_monthly: reach per week and month, campaign and account (ADR 0035). */
export const linkedinReachWeekly = reachMapping("linkedin-ads", "week");
export const linkedinReachMonthly = reachMapping("linkedin-ads", "month");
