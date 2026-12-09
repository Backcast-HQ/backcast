// Klaviyo streams into wh (ADR 0002). Field names follow the Reporting API's statistics in
// camelCase. Campaigns and flows are disjoint and add up. Counts are Klaviyo's totals, not its
// unique counts, because a person unique on two days is one person over both.
import { decimalString } from "@backcast/connectors-sdk";
import { emailCampaignDaily, emailCampaigns, emailFlowDaily, emailFlows } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();
const id = z.string().min(1).max(100);

const measures = {
  date: z.iso.date(),
  /** send_channel, lowercased: email, sms, mobile_push. */
  sendChannel: z.string().regex(/^[a-z][a-z_]{0,40}$/),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  /** The account's conversion metric (Placed Order by default), by its Klaviyo metric id. */
  conversionMetricId: id,
  conversions: count,
  /** conversion_value, in the account's currency. */
  conversionValue: decimalString.refine((v) => !v.startsWith("-"), "is negative"),
  currency: z.string().regex(/^[A-Z]{3}$/),
};

/** campaign_performance_daily: campaign sends per day and channel, keyed [campaignId, sendChannel]. */
export const campaignSendsDaily = z.object({
  ...measures,
  campaignId: id,
  campaignName: z.string(),
});

/** flow_performance_daily: flow sends per day and channel, keyed [flowId, sendChannel]. */
export const flowSendsDaily = z.object({
  ...measures,
  flowId: id,
  flowName: z.string(),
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

export const klaviyoCampaigns = defineWhMapping({
  provider: "klaviyo",
  stream: "campaign_performance_daily",
  table: emailCampaignDaily,
  payload: campaignSendsDaily,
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

export const klaviyoFlows = defineWhMapping({
  provider: "klaviyo",
  stream: "flow_performance_daily",
  table: emailFlowDaily,
  payload: flowSendsDaily,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), flowId: row.flowId }],
  dimension: {
    table: emailFlows,
    key: [emailFlows.workspaceId, emailFlows.connectionId, emailFlows.flowId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        flowId: row.flowId,
        name: row.flowName,
      },
    ],
  },
});
