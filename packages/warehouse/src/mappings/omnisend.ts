// Omnisend streams into wh (ADR 0026, 0042): campaigns and automations as the email tables'
// campaigns and flows, per brand day and channel, as Omnisend's own source. Campaigns and
// automations are disjoint and add up. Each message's results are on the day it was sent, as
// Omnisend's reports group them; `delivered` is Omnisend's sent less its failed, since it reports
// no delivered count.
import { decimalString } from "@backcast/connectors-sdk";
import { emailCampaignDaily, emailCampaigns, emailFlowDaily, emailFlows } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();
const id = z.string().min(1).max(100);

const measures = {
  date: z.iso.date(),
  /** messageChannel, as Klaviyo's are named: email, sms, mobile_push. */
  sendChannel: z.enum(["email", "sms", "mobile_push"]),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  /** Omnisend's attributed orders: one fixed id, as Omnisend names no conversion metric. */
  conversionMetricId: z.literal("omnisend_attributed_order"),
  conversions: count,
  /** attributedRevenue, in the Omnisend brand's currency. */
  conversionValue: decimalString.refine((v) => !v.startsWith("-"), "is negative"),
  currency: z.string().regex(/^[A-Z]{3}$/),
};

/** campaign_daily: campaign sends per day and channel, keyed [campaignId, sendChannel]. */
export const omnisendCampaignDay = z.object({
  ...measures,
  campaignId: id,
  campaignName: z.string(),
});

/** automation_daily: automation sends per day and channel, keyed [automationId, sendChannel]. */
export const omnisendAutomationDay = z.object({
  ...measures,
  automationId: id,
  automationName: z.string(),
});

type Measures = z.infer<z.ZodObject<typeof measures>>;

function measuresOf(row: Measures, ctx: MapContext) {
  return {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    date: row.date,
    sendChannel: row.sendChannel,
    sourceTz: ctx.sourceTz,
    currency: row.currency,
    recipients: row.recipients,
    delivered: row.delivered,
    bounced: row.bounced,
    opens: row.opens,
    clicks: row.clicks,
    unsubscribes: row.unsubscribes,
    conversionMetricId: row.conversionMetricId,
    conversions: row.conversions,
    conversionValue: row.conversionValue,
    runId: ctx.runId,
  };
}

export const omnisendCampaigns = defineWhMapping({
  provider: "omnisend",
  stream: "campaign_daily",
  table: emailCampaignDaily,
  payload: omnisendCampaignDay,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), campaignId: row.campaignId }],
  dimension: {
    table: emailCampaigns,
    key: [emailCampaigns.workspaceId, emailCampaigns.connectionId, emailCampaigns.campaignId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        campaignId: row.campaignId,
        name: row.campaignName,
      },
    ],
  },
});

export const omnisendAutomations = defineWhMapping({
  provider: "omnisend",
  stream: "automation_daily",
  table: emailFlowDaily,
  payload: omnisendAutomationDay,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), flowId: row.automationId }],
  dimension: {
    table: emailFlows,
    key: [emailFlows.workspaceId, emailFlows.connectionId, emailFlows.flowId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        flowId: row.automationId,
        name: row.automationName,
      },
    ],
  },
});
