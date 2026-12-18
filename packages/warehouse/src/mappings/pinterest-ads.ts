// Pinterest Ads streams into wh (ADR 0002), into the same ad tables as Google, Meta and TikTok.
// Field names follow the connector's rows. Campaign rows carry no conversions (null, not zero), as
// Meta's and TikTok's don't; conversions come from the actions stream, classified into Google's
// category names. Pinterest's engagement total loads as the ad engagement count (ADR 0023), and its
// outbound clicks as link clicks (ADR 0035). Saves have no wh column yet (ADR 0022 leaves `saves`
// to its own ADR), so they stay in raw, with the outbound clicks and engagements of ad groups and
// ads, whose tables have no column for them.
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

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** The delivery every level reports: paid impressions, Pin clicks and spend, with the raw-only rest. */
const delivery = {
  impressions: count,
  /** CLICKTHROUGH_1: paid Pin clicks, Ads Manager's "Pin clicks". */
  clicks: count,
  /** SPEND_IN_MICRO_DOLLAR, as an exact decimal in the ad account's currency. */
  spend: decimalString,
  /** OUTBOUND_CLICK_1: clicks through to the advertiser's site. */
  outboundClicks: count,
  /** REPIN_1: Pins saved. Raw only. */
  saves: count,
  /** ENGAGEMENT_1: Pinterest's own total of saves, clicks and swipes. */
  engagements: count,
  currency,
};

/** campaign_report_daily: the campaign-level daily report, keyed [campaignId]. */
export const pinterestCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when the report leaves it blank (an archived campaign). */
  campaignName: z.string(),
  /** AWARENESS, CONSIDERATION, WEB_CONVERSION, CATALOG_SALES and so on. */
  objective: z.string().optional(),
  ...delivery,
});

/** campaign_actions_daily: conversions per campaign, day and type, keyed [campaignId, actionType]. */
export const pinterestCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** checkout, add_to_cart, signup or lead. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/** ad_group_report_daily: the ad group report, keyed [campaignId, adGroupId]. */
export const pinterestAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adGroupName: z.string(),
  ...delivery,
});

/** ad_report_daily: the ad (pin promotion) report, keyed [campaignId, adGroupId, adId]. */
export const pinterestAdReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  ...delivery,
});

/** ad_actions_daily: conversions per ad, keyed [campaignId, adGroupId, adId, actionType]. */
export const pinterestAdActionsDaily = pinterestCampaignActionsDaily.extend({
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
});

/**
 * Each type is its own Pinterest tag event, so none overlaps another. Checkouts count as
 * purchases; a lead is the tag's lead event, a form filled on the advertiser's site.
 */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  checkout: { category: "PURCHASE", name: "Checkouts" },
  add_to_cart: { category: "ADD_TO_CART", name: "Add to cart" },
  signup: { category: "SIGNUP", name: "Sign-ups" },
  lead: { category: "SUBMIT_LEAD_FORM", name: "Leads" },
};

export function pinterestActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name as Pinterest Ads Manager words it; the type code for one we don't know. */
export function pinterestActionName(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.name ?? actionType)
    : actionType;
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

const paid = (row: { impressions: number; clicks: number; spend: string }) => ({
  impressions: row.impressions,
  clicks: row.clicks,
  spend: row.spend,
  conversions: null,
  conversionsValue: null,
});

const actionName = {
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
      name: pinterestActionName(row.actionType),
    },
  ],
};

export const pinterestCampaignReport = defineWhMapping({
  provider: "pinterest-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: pinterestCampaignReportDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      ...paid(row),
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      engagements: row.engagements,
      linkClicks: row.outboundClicks,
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
        // A blank name would make a blank effort: the id names it rather than nothing.
        name: row.campaignName || `Pinterest campaign ${row.campaignId}`,
        campaignType: row.objective ?? null,
      },
    ],
  },
});

export const pinterestCampaignActions = defineWhMapping({
  provider: "pinterest-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: pinterestCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: pinterestActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});

export const pinterestAdGroups = defineWhMapping({
  provider: "pinterest-ads",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: pinterestAdGroupReportDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), adGroupId: row.adGroupId, ...paid(row) }],
  dimension: {
    table: adGroups,
    key: [adGroups.workspaceId, adGroups.connectionId, adGroups.adGroupId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adGroupId,
        campaignId: row.campaignId,
        name: row.adGroupName || `Pinterest ad group ${row.adGroupId}`,
      },
    ],
  },
});

export const pinterestAds = defineWhMapping({
  provider: "pinterest-ads",
  stream: "ad_report_daily",
  table: adDaily,
  payload: pinterestAdReportDaily,
  map: (row, ctx) => [
    { ...facts(ctx, row), adGroupId: row.adGroupId, adId: row.adId, ...paid(row) },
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
        status: null,
        adType: null,
        finalUrl: null,
      },
    ],
  },
});

export const pinterestAdActions = defineWhMapping({
  provider: "pinterest-ads",
  stream: "ad_actions_daily",
  table: adDetailActionDaily,
  payload: pinterestAdActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: row.adId,
      actionId: row.actionType,
      actionCategory: pinterestActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});
