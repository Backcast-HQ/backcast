// Mailchimp streams into wh (ADR 0026, amended at build): each campaign as an email campaign on the
// brand day it was sent, with its lifetime counts. Conversions are the orders Mailchimp attributes
// through a connected store, or null together where the account has none.
import { emailCampaignDaily, emailCampaigns } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();

/**
 * What Mailchimp's conversions count, so reports filter conversions by type: the orders its
 * connected store attributes to a campaign, valued at their totals.
 */
export const MAILCHIMP_ORDERS = "mailchimp_ecommerce_orders";

/** campaigns: each campaign's lifetime counts on the day it was sent, keyed [campaignId]. */
export const mailchimpCampaignDaily = z
  .object({
    date: z.iso.date(),
    campaignId: z.string().min(1).max(100),
    campaignName: z.string(),
    /** Mailchimp's emails_sent. */
    recipients: count,
    /** Sent less every bounce. */
    delivered: count,
    bounced: count,
    /** Mailchimp's own open and click totals: never added to another platform's (ADR 0042). */
    opens: count,
    clicks: count,
    unsubscribes: count,
    conversions: count.nullable(),
    conversionValue: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/)
      .nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .refine(
    (r) => (r.conversions === null) === (r.conversionValue === null),
    "conversions and their value are known together",
  );

export const mailchimpCampaigns = defineWhMapping({
  provider: "mailchimp",
  stream: "campaigns",
  table: emailCampaignDaily,
  payload: mailchimpCampaignDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      sendChannel: "email",
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      recipients: row.recipients,
      delivered: row.delivered,
      bounced: row.bounced,
      opens: row.opens,
      clicks: row.clicks,
      unsubscribes: row.unsubscribes,
      // No connected store: Mailchimp attributes no orders, so unknown, never 0 (ADR 0026).
      conversionMetricId: row.conversions === null ? null : MAILCHIMP_ORDERS,
      conversions: row.conversions,
      conversionValue: row.conversionValue,
      runId: ctx.runId,
    },
  ],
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
