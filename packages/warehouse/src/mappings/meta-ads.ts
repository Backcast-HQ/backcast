// Meta Ads streams into wh (ADR 0002). Field names follow the Marketing API's Insights fields in
// camelCase. Meta has no single conversions field, so campaign rows carry none (null, not zero);
// conversions come from the actions breakdown, classified into Google's category names.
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

/** reach_weekly and reach_monthly: Meta's reach per week and month, campaign and account. */
export const metaReachWeekly = reachMapping("meta-ads", "week");
export const metaReachMonthly = reachMapping("meta-ads", "month");
