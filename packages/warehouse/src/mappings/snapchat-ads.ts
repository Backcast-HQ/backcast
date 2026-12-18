// Snapchat Ads streams into wh (ADR 0002), into the same ad tables as the other ad platforms, each
// row read as Snapchat's own (ADR 0042). Field names follow the connector's rows. Campaign rows
// carry no conversions (null, not zero), as Meta's, TikTok's and Pinterest's don't; conversions
// come from the actions stream, classified into Google's category names. Swipe ups load as clicks,
// and Snap's video views (two seconds, or a swipe up) as two-second video views (ADR 0035). Ad
// squads load as ad groups.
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
  /** Swipe ups, Snap's click. */
  clicks: count,
  /** Micro-currency spend, as an exact decimal in the ad account's currency. */
  spend: decimalString,
  /** Two seconds watched in a row, or a swipe up. */
  videoViews: count,
  currency,
};

/** campaign_report_daily: the campaign stats, keyed [campaignId]. */
export const snapchatCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string().min(1),
  /** AWARENESS, WEB_CONVERSION, CATALOG_SALES and so on. */
  objective: z.string().optional(),
  ...delivery,
});

/** campaign_actions_daily: conversions per campaign, day and type, keyed [campaignId, actionType]. */
export const snapchatCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** purchase, add_cart or sign_up. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/** ad_squad_report_daily: the ad squad stats, keyed [campaignId, adSquadId]. */
export const snapchatAdSquadReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSquadId: z.string().min(1),
  adSquadName: z.string().min(1),
  ...delivery,
});

/** ad_report_daily: the ad stats, keyed [campaignId, adSquadId, adId]. */
export const snapchatAdReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSquadId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  ...delivery,
});

/** ad_actions_daily: conversions per ad, keyed [campaignId, adSquadId, adId, actionType]. */
export const snapchatAdActionsDaily = snapchatCampaignActionsDaily.extend({
  adSquadId: z.string().min(1),
  adId: z.string().min(1),
});

/** Each type is its own Snap Pixel event, so none overlaps another. */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  purchase: { category: "PURCHASE", name: "Purchases" },
  add_cart: { category: "ADD_TO_CART", name: "Add to cart" },
  sign_up: { category: "SIGNUP", name: "Sign ups" },
};

export function snapchatActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name as Snap's Ads Manager words it; the type code for one we don't know. */
export function snapchatActionName(actionType: string): string {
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
      name: snapchatActionName(row.actionType),
    },
  ],
};

export const snapchatCampaignReport = defineWhMapping({
  provider: "snapchat-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: snapchatCampaignReportDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      ...paid(row),
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      videoViews2s: row.videoViews,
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

export const snapchatCampaignActions = defineWhMapping({
  provider: "snapchat-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: snapchatCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: snapchatActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});

export const snapchatAdSquads = defineWhMapping({
  provider: "snapchat-ads",
  stream: "ad_squad_report_daily",
  table: adGroupDaily,
  payload: snapchatAdSquadReportDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), adGroupId: row.adSquadId, ...paid(row) }],
  dimension: {
    table: adGroups,
    key: [adGroups.workspaceId, adGroups.connectionId, adGroups.adGroupId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adSquadId,
        campaignId: row.campaignId,
        name: row.adSquadName,
      },
    ],
  },
});

export const snapchatAds = defineWhMapping({
  provider: "snapchat-ads",
  stream: "ad_report_daily",
  table: adDaily,
  payload: snapchatAdReportDaily,
  map: (row, ctx) => [
    { ...facts(ctx, row), adGroupId: row.adSquadId, adId: row.adId, ...paid(row) },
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
        adGroupId: row.adSquadId,
        name: row.adName,
        status: null,
        adType: null,
        finalUrl: null,
      },
    ],
  },
});

export const snapchatAdActions = defineWhMapping({
  provider: "snapchat-ads",
  stream: "ad_actions_daily",
  table: adDetailActionDaily,
  payload: snapchatAdActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adSquadId,
      adId: row.adId,
      actionId: row.actionType,
      actionCategory: snapchatActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});
