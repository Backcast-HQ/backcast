// Microsoft Advertising streams into wh (ADR 0002, 0035), into the same ad tables as Google Ads.
// Field names follow the connector's rows, which follow Google's; amounts arrive as exact decimal
// strings in the account's currency. Campaign conversions are Microsoft's own conversions (goals
// counted in conversions), as Google's are its primary actions; the goal rows hold every goal,
// classified into Google's category names.
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  adSearchTermDaily,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const code = z.string().regex(/^[A-Z][A-Z0-9_]{0,60}$/);
const id = z.string().regex(/^\d{1,20}$/);

/** What every level reports. */
const core = {
  impressions: count,
  clicks: count,
  /** Spend, in the account's currency. */
  spend: decimalString,
  /** ConversionsQualified and Revenue: goals counted in conversions. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** AllConversionsQualified and AllRevenue: every goal. */
  allConversions: decimalString,
  allConversionsValue: decimalString,
};

function coreColumns(row: z.infer<z.ZodObject<typeof core>>) {
  return {
    impressions: row.impressions,
    clicks: row.clicks,
    spend: row.spend,
    conversions: row.conversions,
    conversionsValue: row.conversionsValue,
    allConversions: row.allConversions,
    allConversionsValue: row.allConversionsValue,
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

/** campaign_performance_daily: one row per campaign and day, keyed [campaignId]. */
export const microsoftCampaignPerformanceDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string().min(1),
  /** Active, Paused, Deleted and so on, as Microsoft words it. */
  campaignStatus: z.string().optional(),
  /** CampaignType as a code: SEARCH_AND_CONTENT, SHOPPING, PERFORMANCE_MAX, AUDIENCE. */
  campaignType: code.optional(),
  ...core,
  /**
   * ViewThroughConversionsQualified. Fractional, and wh's view-through column holds whole
   * conversions, so it stays in raw.
   */
  viewThroughConversions: decimalString,
  currency,
});

/**
 * conversion_goal_daily: conversions per campaign, day and conversion goal, keyed [campaignId,
 * goalId]. Includes goals excluded from bidding, which the campaign totals leave out: filter by
 * category, never sum with the totals.
 */
export const microsoftConversionGoalDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  goalId: id,
  goalName: z.string().min(1),
  goalType: z.string().optional(),
  /** The goal's category as Backcast names categories: PURCHASE, SUBMIT_LEAD_FORM, DEFAULT. */
  goalCategory: z.string().regex(/^[A-Z][A-Z_]{0,60}$/),
  /** AllConversionsQualified and AllRevenue. */
  conversions: decimalString,
  conversionsValue: decimalString,
  primaryConversions: decimalString,
  primaryConversionsValue: decimalString,
  currency,
});

/** ad_group_daily: ad groups per day, keyed [campaignId, adGroupId]. A re-cut of the campaigns. */
export const microsoftAdGroupDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string().min(1),
  adGroupStatus: z.string().optional(),
  adGroupType: code,
  ...core,
  currency,
});

/** keyword_daily: keywords per day, keyed [campaignId, adGroupId, criterionId]. */
export const microsoftKeywordDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  /** KeywordId. */
  criterionId: id,
  keywordText: z.string().min(1).max(500),
  /** BidMatchType: EXACT, PHRASE, BROAD. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  keywordStatus: z.string().optional(),
  ...core,
  currency,
});

/**
 * search_term_daily: search terms per ad group and day, keyed [campaignId, adGroupId, kind,
 * searchTerm, matchType]. Capped: each ad group's day folds its tail into one row of kind "other",
 * "(other)", with no match type.
 */
export const microsoftSearchTermDaily = z
  .object({
    date: z.iso.date(),
    campaignId: id,
    adGroupId: id,
    kind: z.enum(["term", "other"]),
    searchTerm: z.string().min(1).max(1000),
    /** DeliveredMatchType: EXACT, PHRASE, BROAD. */
    matchType: z.string().regex(/^([A-Z][A-Z_]{0,30})?$/),
    ...core,
    currency,
  })
  .refine((r) => r.kind === "term" || (r.searchTerm === "(other)" && r.matchType === ""), {
    message: 'the folded tail has search term "(other)" and no match type',
    path: ["searchTerm"],
  });

export const microsoftCampaignPerformance = defineWhMapping({
  provider: "microsoft-ads",
  stream: "campaign_performance_daily",
  table: adCampaignDaily,
  payload: microsoftCampaignPerformanceDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), ...coreColumns(row) }],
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
        campaignType: row.campaignType ?? null,
      },
    ],
  },
});

export const microsoftConversionGoals = defineWhMapping({
  provider: "microsoft-ads",
  stream: "conversion_goal_daily",
  table: adConversionActionDaily,
  payload: microsoftConversionGoalDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.goalId,
      actionCategory: row.goalCategory,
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
        actionId: row.goalId,
        name: row.goalName,
      },
    ],
  },
});

export const microsoftAdGroups = defineWhMapping({
  provider: "microsoft-ads",
  stream: "ad_group_daily",
  table: adGroupDaily,
  payload: microsoftAdGroupDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), adGroupId: row.adGroupId, ...coreColumns(row) }],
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
        status: row.adGroupStatus ?? null,
        adGroupType: row.adGroupType,
      },
    ],
  },
});

export const microsoftKeywords = defineWhMapping({
  provider: "microsoft-ads",
  stream: "keyword_daily",
  table: adKeywordDaily,
  payload: microsoftKeywordDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      criterionId: row.criterionId,
      ...coreColumns(row),
    },
  ],
  dimension: {
    table: adKeywords,
    key: [
      adKeywords.workspaceId,
      adKeywords.connectionId,
      adKeywords.adGroupId,
      adKeywords.criterionId,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adGroupId,
        criterionId: row.criterionId,
        campaignId: row.campaignId,
        text: row.keywordText,
        matchType: row.matchType,
        status: row.keywordStatus ?? null,
      },
    ],
  },
});

export const microsoftSearchTerms = defineWhMapping({
  provider: "microsoft-ads",
  stream: "search_term_daily",
  table: adSearchTermDaily,
  payload: microsoftSearchTermDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      searchTerm: row.searchTerm,
      matchType: row.matchType || null,
      folded: row.kind === "other",
      ...coreColumns(row),
    },
  ],
});
