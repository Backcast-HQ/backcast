// Criteo streams into wh (ADR 0002), into the same ad tables as the other ad platforms, each row
// read as Criteo's own (ADR 0042). Field names follow the connector's rows. Campaign rows carry no
// conversions (null, not zero); sales come from the actions streams, post-click and post-view as
// separate actions, never added together.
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
import { defineWhMapping, type MapContext } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** The delivery every level reports: Criteo's displays are its impressions. */
const delivery = {
  impressions: count,
  clicks: count,
  /** Criteo's advertiser cost, as an exact decimal in the connection's currency. */
  spend: decimalString,
  currency,
};

/** campaign_report_daily: the campaign report, keyed [campaignId]. */
export const criteoCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string().min(1),
  ...delivery,
});

/** campaign_actions_daily: sales per campaign, day and attribution, keyed [campaignId, actionType]. */
export const criteoCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** sales_post_click_30d or sales_post_view_24h. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/** ad_group_report_daily: the ad set report, keyed [campaignId, adGroupId]. */
export const criteoAdGroupReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  adGroupName: z.string().min(1),
  ...delivery,
});

/** ad_group_actions_daily: sales per ad set, keyed [campaignId, adGroupId, actionType]. */
export const criteoAdGroupActionsDaily = criteoCampaignActionsDaily.extend({
  adGroupId: z.string().min(1),
});

/**
 * Post-click sales are Criteo's purchases. Post-view sales are stored on their own, never added to
 * them: a brand that wants them counted picks them as a purchase action.
 */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  sales_post_click_30d: { category: "PURCHASE", name: "Sales (post-click, 30 days)" },
  sales_post_view_24h: { category: "DEFAULT", name: "Sales (post-view, 24 hours)" },
};

export function criteoActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name, as Criteo's attribution words it; the type code for one we don't know. */
export function criteoActionName(actionType: string): string {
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
      name: criteoActionName(row.actionType),
    },
  ],
};

export const criteoCampaignReport = defineWhMapping({
  provider: "criteo",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: criteoCampaignReportDaily,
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
        campaignType: null,
      },
    ],
  },
});

export const criteoCampaignActions = defineWhMapping({
  provider: "criteo",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: criteoCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: criteoActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});

export const criteoAdGroups = defineWhMapping({
  provider: "criteo",
  stream: "ad_group_report_daily",
  table: adGroupDaily,
  payload: criteoAdGroupReportDaily,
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

export const criteoAdGroupActions = defineWhMapping({
  provider: "criteo",
  stream: "ad_group_actions_daily",
  table: adDetailActionDaily,
  payload: criteoAdGroupActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      adGroupId: row.adGroupId,
      adId: null,
      actionId: row.actionType,
      actionCategory: criteoActionCategory(row.actionType),
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
    },
  ],
  dimension: actionName,
});
