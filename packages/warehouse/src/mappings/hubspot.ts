// HubSpot streams into wh (ADR 0022). Contacts land as daily counts, deals as records replaced
// whole (and removed on a tombstone), and marketing emails in the email tables with no attributed
// conversions. Every day is the brand's reporting zone: the connection's zone is set to it when
// connecting, and deals are bucketed from their instants here.
import { dayIn, decimalString } from "@backcast/connectors-sdk";
import {
  crmContactDaily,
  crmDeals,
  crmPipelines,
  emailCampaignDaily,
  emailCampaigns,
} from "@backcast/db";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();
const value = z.string().max(100);
const instant = z.iso.datetime({ offset: true });

/** contact_daily: contacts created per day, keyed [lifecycleStage, originalSource]. */
export const contactsDaily = z.object({
  date: z.iso.date(),
  /** HubSpot's internal value, '' where unset. */
  lifecycleStage: value,
  originalSource: value,
  contacts: z.int().positive(),
});

const liveDeal = z.object({
  date: z.iso.date(),
  dealId: z.string().regex(/^[0-9]{1,30}$/),
  /** When it was created: the record's instant. */
  happenedAt: instant,
  deleted: z.literal(false),
  closedAt: instant.nullable(),
  pipelineId: z.string().min(1).max(100),
  pipelineLabel: z.string(),
  stageId: z.string().min(1).max(100),
  stageLabel: z.string(),
  isClosed: z.boolean(),
  isWon: z.boolean(),
  /** amount_in_home_currency; null with no amount. */
  amount: decimalString.refine((v) => !v.startsWith("-"), "is negative").nullable(),
  /** The portal's company currency. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  originalSource: value,
});

/** A deal HubSpot archived (deleted or merged away), dated the day it went: removes the deal. */
const deletedDeal = z.object({
  date: z.iso.date(),
  dealId: z.string().regex(/^[0-9]{1,30}$/),
  /** When it was archived. */
  happenedAt: instant,
  deleted: z.literal(true),
});

/** deals: one row per deal changed or archived, restated by dealId. */
export const dealRecord = z
  .discriminatedUnion("deleted", [liveDeal, deletedDeal])
  .refine((d) => d.deleted || !d.isWon || d.isClosed, "a won deal is closed");

/** marketing_emails: one row per email on its publish day with its lifetime counters. */
export const marketingEmailDaily = z.object({
  date: z.iso.date(),
  emailId: z.string().min(1).max(100),
  emailName: z.string(),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  /** The portal's company currency, as the email tables hold one. */
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const hubspotContacts = defineWhMapping({
  provider: "hubspot",
  stream: "contact_daily",
  table: crmContactDaily,
  payload: contactsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      lifecycleStage: row.lifecycleStage,
      originalSource: row.originalSource,
      sourceTz: ctx.sourceTz,
      contacts: row.contacts,
      runId: ctx.runId,
    },
  ],
});

export const hubspotDeals = defineWhGroupMapping({
  provider: "hubspot",
  stream: "deals",
  table: crmDeals,
  group: crmDeals.dealId,
  payload: dealRecord,
  map: (row, ctx) =>
    row.deleted
      ? []
      : [
          {
            workspaceId: ctx.workspaceId,
            connectionId: ctx.connectionId,
            dealId: row.dealId,
            createdAt: new Date(row.happenedAt),
            reportDate: dayIn(row.happenedAt, ctx.reportTz),
            closedAt: row.closedAt === null ? null : new Date(row.closedAt),
            closedReportDate: row.closedAt === null ? null : dayIn(row.closedAt, ctx.reportTz),
            reportTz: ctx.reportTz,
            pipelineId: row.pipelineId,
            stageId: row.stageId,
            isClosed: row.isClosed,
            isWon: row.isWon,
            amount: row.amount,
            currency: row.amount === null ? null : row.currency,
            originalSource: row.originalSource,
            runId: ctx.runId,
          },
        ],
  dimension: {
    table: crmPipelines,
    key: [
      crmPipelines.workspaceId,
      crmPipelines.connectionId,
      crmPipelines.pipelineId,
      crmPipelines.stageId,
    ],
    map: (row, ctx) =>
      row.deleted
        ? []
        : [
            {
              workspaceId: ctx.workspaceId,
              connectionId: ctx.connectionId,
              pipelineId: row.pipelineId,
              stageId: row.stageId,
              pipelineLabel: row.pipelineLabel,
              stageLabel: row.stageLabel,
            },
          ],
  },
});

export const hubspotEmails = defineWhMapping({
  provider: "hubspot",
  stream: "marketing_emails",
  table: emailCampaignDaily,
  payload: marketingEmailDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.emailId,
      // Its own channel, so no shared email metric counts it: HubSpot's docs don't say whether its
      // opens and clicks are unique or total, or bot-filtered, so they can't be summed with
      // Klaviyo's, and its delivered alone would skew open and click rates (ADR 0022, amended).
      // Efforts are still made from it; the raw counters stay whole in raw.
      sendChannel: "hubspot_email",
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      recipients: row.recipients,
      delivered: row.delivered,
      bounced: row.bounced,
      opens: row.opens,
      clicks: row.clicks,
      unsubscribes: row.unsubscribes,
      // HubSpot attributes no orders to an email: not reported, never 0.
      conversionMetricId: null,
      conversions: null,
      conversionValue: null,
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
        campaignId: row.emailId,
        name: row.emailName,
      },
    ],
  },
});
