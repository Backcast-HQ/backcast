// Amazon Ads streams into wh (ADR 0002, 0035), into the same ad tables as Google's. Field names
// follow the connector's rows. Amazon reports one conversion, purchases within 7 days of a click,
// with their sales: they fill each level's conversions and value, and land as the campaign's one
// PURCHASE action. The 14-day pair and units sold stay in raw: no column holds them.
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
const id = z.string().regex(/^\d{1,30}$/);
const code = z.string().regex(/^[A-Z][A-Z_]{0,30}$/);

/** The campaign type every Sponsored Products campaign lands with. */
export const SPONSORED_PRODUCTS = "SPONSORED_PRODUCTS";

/** What every level reports: delivery, and 7-day attributed purchases and their sales. */
const delivery = {
  impressions: count,
  clicks: count,
  spend: decimalString,
  purchases7d: count,
  sales7d: decimalString,
};

/** campaign_report_daily: Sponsored Products campaigns per day, keyed [campaignId]. */
export const amazonCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string(),
  campaignStatus: z.string().optional(),
  ...delivery,
  purchases14d: count,
  sales14d: decimalString,
  unitsSold7d: count,
  currency,
});

/** campaign_actions_daily: purchases per campaign and day, keyed [campaignId, actionType]. */
export const amazonCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  /** purchases_7d, the only one. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/** ad_group_report_daily: ad groups per day, keyed [campaignId, adGroupId]. */
export const amazonAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string(),
  adGroupStatus: z.string().optional(),
  ...delivery,
  currency,
});

/** keyword_report_daily: keywords per day, keyed [campaignId, adGroupId, keywordId]. */
export const amazonKeywordDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  keywordId: id,
  keywordText: z.string().min(1).max(500),
  matchType: code,
  keywordStatus: z.string().optional(),
  ...delivery,
  currency,
});

/** search_term_report_daily: keyed [campaignId, adGroupId, searchTerm, matchType]. */
export const amazonSearchTermDaily = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  searchTerm: z.string().min(1).max(1000),
  matchType: code,
  ...delivery,
  currency,
});

const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  purchases_7d: { category: "PURCHASE", name: "Purchases on Amazon (7-day click)" },
};

export function amazonActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

export function amazonActionName(actionType: string): string {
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

/** Delivery and purchases as every re-cut's columns; Amazon has no "all conversions". */
const measures = (row: z.infer<z.ZodObject<typeof delivery>>) => ({
  impressions: row.impressions,
  clicks: row.clicks,
  spend: row.spend,
  conversions: String(row.purchases7d),
  conversionsValue: row.sales7d,
});

export const amazonCampaignReport = defineWhMapping({
  provider: "amazon-ads",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: amazonCampaignReportDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), ...measures(row) }],
  dimension: {
    table: adCampaigns,
    key: [adCampaigns.workspaceId, adCampaigns.connectionId, adCampaigns.campaignId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        campaignId: row.campaignId,
        name: row.campaignName || `Amazon campaign ${row.campaignId}`,
        status: row.campaignStatus ?? null,
        campaignType: SPONSORED_PRODUCTS,
      },
    ],
  },
});

export const amazonCampaignActions = defineWhMapping({
  provider: "amazon-ads",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: amazonCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: amazonActionCategory(row.actionType),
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
        name: amazonActionName(row.actionType),
      },
    ],
  },
});

export const amazonAdGroups = defineWhMapping({
  provider: "amazon-ads",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: amazonAdGroupReportDaily,
  map: (row, ctx) => [{ ...facts(ctx, row), adGroupId: row.adGroupId, ...measures(row) }],
  dimension: {
    table: adGroups,
    key: [adGroups.workspaceId, adGroups.connectionId, adGroups.adGroupId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        adGroupId: row.adGroupId,
        campaignId: row.campaignId,
        name: row.adGroupName || `Amazon ad group ${row.adGroupId}`,
        status: row.adGroupStatus ?? null,
      },
    ],
  },
});

export const amazonKeywords = defineWhMapping({
  provider: "amazon-ads",
  stream: "keyword_report_daily",
  table: adKeywordDaily,
  payload: amazonKeywordDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      criterionId: row.keywordId,
      ...measures(row),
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
        criterionId: row.keywordId,
        campaignId: row.campaignId,
        text: row.keywordText,
        matchType: row.matchType,
        status: row.keywordStatus ?? null,
      },
    ],
  },
});

export const amazonSearchTerms = defineWhMapping({
  provider: "amazon-ads",
  stream: "search_term_report_daily",
  table: adSearchTermDaily,
  payload: amazonSearchTermDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      searchTerm: row.searchTerm,
      matchType: row.matchType,
      folded: false,
      ...measures(row),
    },
  ],
});
