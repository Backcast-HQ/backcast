// Attentive streams into wh (ADR 0055, 0042): its data feeds' messages as the email tables'
// campaigns (ONE_TIME) and flows (AUTOMATED), per brand day and channel, as Attentive's own source.
// A message is the finest grain the feeds name, so its id is the campaign or flow id. A text's
// `delivered` is its sends, as the feed has no text delivery event, so no SMS delivery rate reads
// Attentive (ADR 0058). Conversions are the orders the Conversions feed attributes to a message.
import { decimalString } from "@backcast/connectors-sdk";
import { emailCampaignDaily, emailCampaigns, emailFlowDaily, emailFlows } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();

/** campaign_daily and journey_daily: one message's counts per day and channel. */
export const attentiveMessageDay = z.object({
  date: z.iso.date(),
  messageId: z.string().min(1).max(100),
  messageName: z.string(),
  sendChannel: z.enum(["sms", "email"]),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  /** The Conversions feed's orders: one fixed id, as the feed names no conversion metric. */
  conversionMetricId: z.literal("attentive_attributed_order"),
  conversions: count,
  /** Summed order values, in the currency the connection took when it was made. */
  conversionValue: decimalString.refine((v) => !v.startsWith("-"), "is negative"),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
type MessageDay = z.infer<typeof attentiveMessageDay>;

function measuresOf(row: MessageDay, ctx: MapContext) {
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

export const attentiveCampaigns = defineWhMapping({
  provider: "attentive",
  stream: "campaign_daily",
  table: emailCampaignDaily,
  payload: attentiveMessageDay,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), campaignId: row.messageId }],
  dimension: {
    table: emailCampaigns,
    key: [emailCampaigns.workspaceId, emailCampaigns.connectionId, emailCampaigns.campaignId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        campaignId: row.messageId,
        name: row.messageName,
      },
    ],
  },
});

export const attentiveJourneys = defineWhMapping({
  provider: "attentive",
  stream: "journey_daily",
  table: emailFlowDaily,
  payload: attentiveMessageDay,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), flowId: row.messageId }],
  dimension: {
    table: emailFlows,
    key: [emailFlows.workspaceId, emailFlows.connectionId, emailFlows.flowId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        flowId: row.messageId,
        name: row.messageName,
      },
    ],
  },
});
