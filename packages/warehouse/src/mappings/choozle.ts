// Choozle streams into wh (ADR 0002), into the same ad tables as Google, Meta, TikTok and
// LinkedIn. Field names follow the connector's rows: campaign-days summed from Choozle's ad
// groups, in UTC and US dollars. Campaign rows carry no conversions (null, not zero): conversions
// come from the actions stream, one action per conversion pixel and attribution. Auctions bid on
// stay in raw. Ad groups (line items) and their conversions land as re-cuts (ADR 0035).
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDetailActionDaily,
  adGroupDaily,
  adGroups,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** campaign_report_daily: a campaign's ad groups summed per day (UTC), keyed [campaignId]. */
export const choozleCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when Choozle sends none. */
  campaignName: z.string(),
  /** impressions_won: impressions served. */
  impressions: count,
  clicks: count,
  /** advertiser_cost: what the advertiser is billed. */
  spend: decimalString,
  currency,
});

/** campaign_actions_daily: conversions per campaign, day, pixel and attribution. */
export const choozleCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** pixel_<1-5>_post_click or pixel_<1-5>_post_view. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

const ACTION = /^pixel_([1-5])_post_(click|view)$/;

/**
 * The API says nothing of what each pixel counts (a purchase, a sign-up, a page visit), so every
 * one stays DEFAULT: stored, filterable, never counted as a purchase.
 */
export function choozleActionCategory(_actionType: string): string {
  return "DEFAULT";
}

/** `pixel_2_post_view` -> "Conversion pixel 2 (post-view)"; the type code for one we don't know. */
export function choozleActionName(actionType: string): string {
  const match = ACTION.exec(actionType);
  return match ? `Conversion pixel ${match[1]} (post-${match[2]})` : actionType;
}

export const choozleCampaignReport = defineWhMapping({
  provider: "choozle",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: choozleCampaignReportDaily,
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
        name: row.campaignName || `Choozle campaign ${row.campaignId}`,
        campaignType: null,
      },
    ],
  },
});

export const choozleCampaignActions = defineWhMapping({
  provider: "choozle",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: choozleCampaignActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      actionId: row.actionType,
      actionCategory: choozleActionCategory(row.actionType),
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
        name: choozleActionName(row.actionType),
      },
    ],
  },
});

/** ad_group_report_daily: one line item per day (UTC), keyed [campaignId, adGroupId]. */
export const choozleAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  /** Empty when Choozle sends none. */
  adGroupName: z.string(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency,
});

/** ad_group_actions_daily: pixel conversions per line item, keyed [campaignId, adGroupId, actionType]. */
export const choozleAdGroupActionsDaily = choozleCampaignActionsDaily.extend({
  adGroupId: z.string().min(1),
});

export const choozleAdGroups = defineWhMapping({
  provider: "choozle",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: choozleAdGroupReportDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      adGroupId: row.adGroupId,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      conversions: null,
      conversionsValue: null,
      runId: ctx.runId,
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
        name: row.adGroupName || `Choozle ad group ${row.adGroupId}`,
      },
    ],
  },
});

export const choozleAdGroupActions = defineWhMapping({
  provider: "choozle",
  stream: "ad_group_actions_daily",
  table: adDetailActionDaily,
  payload: choozleAdGroupActionsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      adGroupId: row.adGroupId,
      adId: null,
      actionId: row.actionType,
      actionCategory: choozleActionCategory(row.actionType),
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
        name: choozleActionName(row.actionType),
      },
    ],
  },
});
