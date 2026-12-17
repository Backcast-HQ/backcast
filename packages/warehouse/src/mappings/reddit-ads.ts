// Reddit Ads streams into wh (ADR 0002), into the same ad tables as the other ad platforms, each
// row read as Reddit's own (ADR 0042). Field names follow the connector's rows. Campaign rows
// carry no conversions (null, not zero), as Meta's, TikTok's and Pinterest's don't; conversions
// come from the actions stream, classified into Google's category names.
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

/** The delivery every level reports. */
const delivery = {
  impressions: count,
  clicks: count,
  /** Micro-currency spend, as an exact decimal in the ad account's currency. */
  spend: decimalString,
  currency,
};

/** campaign_report_daily: the campaign report, keyed [campaignId]. */
export const redditCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string().min(1),
  /** CONVERSIONS, TRAFFIC, IMPRESSIONS and so on. */
  objective: z.string().optional(),
  ...delivery,
});

/** campaign_actions_daily: conversions per campaign, day and type, keyed [campaignId, actionType]. */
export const redditCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** purchase, add_to_cart or sign_up. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/** ad_group_report_daily: the ad group report, keyed [campaignId, adGroupId]. */
export const redditAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adGroupName: z.string().min(1),
  ...delivery,
});

/** ad_report_daily: the ad report, keyed [campaignId, adGroupId, adId]. */
export const redditAdReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  ...delivery,
});

/** ad_actions_daily: conversions per ad, keyed [campaignId, adGroupId, adId, actionType]. */
export const redditAdActionsDaily = redditCampaignActionsDaily.extend({
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
});

/** Each type is its own Reddit Pixel event, so none overlaps another. */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  purchase: { category: "PURCHASE", name: "Purchases" },
  add_to_cart: { category: "ADD_TO_CART", name: "Add to cart" },
  sign_up: { category: "SIGNUP", name: "Sign ups" },
};

export function redditActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name as Reddit's Ads Manager words it; the type code for one we don't know. */
export function redditActionName(actionType: string): string {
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
      name: redditActionName(row.actionType),
    },
  ],
};

export const redditCampaignReport = defineWhMapping({
  provider: "reddit-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: redditCampaignReportDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      ...paid(row),
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      videoViews2s: null,
      engagements: null,
      linkClicks: null,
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

export const redditCampaignActions = defineWhMapping({
  provider: "reddit-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: redditCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: redditActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});

export const redditAdGroups = defineWhMapping({
  provider: "reddit-ads",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: redditAdGroupReportDaily,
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
        name: row.adGroupName,
      },
    ],
  },
});

export const redditAds = defineWhMapping({
  provider: "reddit-ads",
  stream: "ad_report_daily",
  table: adDaily,
  payload: redditAdReportDaily,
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

export const redditAdActions = defineWhMapping({
  provider: "reddit-ads",
  stream: "ad_actions_daily",
  table: adDetailActionDaily,
  payload: redditAdActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: row.adId,
      actionId: row.actionType,
      actionCategory: redditActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});
