// AdRoll streams into wh (ADR 0002), into the same ad tables as the other ad platforms, each row
// read as AdRoll's own (ADR 0042). Field names follow the connector's rows. Campaign rows carry no
// conversions (null, not zero); conversions come from the actions stream, click-through and
// view-through as separate actions, never added together.
import { decimalString } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** campaign_report_daily: the campaign report, keyed [campaignId]. */
export const adrollCampaignReportDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string().min(1),
  impressions: count,
  clicks: count,
  /** AdRoll's cost, as an exact decimal in the advertisable's currency. */
  spend: decimalString,
  currency,
});

/** campaign_actions_daily: conversions per campaign, day and attribution, keyed [campaignId, actionType]. */
export const adrollCampaignActionsDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** click_through or view_through. */
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});

/**
 * Click-through conversions are AdRoll's purchases. View-through conversions are stored on their
 * own, never added to them: a brand that wants them counted picks them as a purchase action.
 */
const ACTIONS: Readonly<Record<string, { category: string; name: string }>> = {
  click_through: { category: "PURCHASE", name: "Conversions (click-through)" },
  view_through: { category: "DEFAULT", name: "Conversions (view-through)" },
};

export function adrollActionCategory(actionType: string): string {
  return Object.hasOwn(ACTIONS, actionType)
    ? (ACTIONS[actionType]?.category ?? "DEFAULT")
    : "DEFAULT";
}

/** The action's name, as AdRoll's attribution words it; the type code for one we don't know. */
export function adrollActionName(actionType: string): string {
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

export const adrollCampaignReport = defineWhMapping({
  provider: "adroll",
  stream: "campaign_report_daily",
  table: adCampaignDaily,
  payload: adrollCampaignReportDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      conversions: null,
      conversionsValue: null,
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

export const adrollCampaignActions = defineWhMapping({
  provider: "adroll",
  stream: "campaign_actions_daily",
  table: adConversionActionDaily,
  payload: adrollCampaignActionsDaily,
  map: (row, ctx) => [
    {
      ...facts(ctx, row),
      actionId: row.actionType,
      actionCategory: adrollActionCategory(row.actionType),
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
        name: adrollActionName(row.actionType),
      },
    ],
  },
});
