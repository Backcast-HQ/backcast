// Google Ads streams into wh (ADR 0002). Field names follow the Google Ads API's GAQL fields in
// camelCase; costs arrive in micros and are converted exactly, never through a float.
import { decimalString, microsToDecimal } from "@backcast/connectors-sdk";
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

/** campaign_performance_daily: one row per campaign and day (segments.date), keyed [campaignId]. */
export const campaignPerformanceDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  /** campaign.status: ENABLED, PAUSED, REMOVED. */
  campaignStatus: z.string().optional(),
  /** campaign.advertising_channel_type: SEARCH, PERFORMANCE_MAX, SHOPPING and so on. */
  channelType: z.string().optional(),
  impressions: count,
  clicks: count,
  /** metrics.cost_micros, as a whole-number string. */
  costMicros: z.string().regex(/^\d+$/),
  /** metrics.conversions and conversions_value: primary conversion actions only, fractional. */
  conversions: decimalString,
  conversionsValue: decimalString,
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

export const googleCampaignPerformance = defineWhMapping({
  provider: "google-ads",
  stream: "campaign_performance_daily",
  table: adCampaignDaily,
  payload: campaignPerformanceDaily,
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
      spend: microsToDecimal(row.costMicros),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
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
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      actionId: row.conversionActionId,
      actionCategory: row.conversionActionCategory,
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
        actionId: row.conversionActionId,
        name: row.conversionActionName,
      },
    ],
  },
});

/** reach_weekly and reach_monthly: reach per week and month, campaign and account (ADR 0035). */
export const googleReachWeekly = reachMapping("google-ads", "week");
export const googleReachMonthly = reachMapping("google-ads", "month");
