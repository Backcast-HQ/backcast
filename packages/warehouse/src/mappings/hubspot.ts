// HubSpot streams into wh (ADR 0022). Contacts land as daily counts, deals as records replaced
// whole (and removed on a tombstone); marketing emails aren't loaded yet (ADR 0022, amended at
// build, item 5). Every day is the brand's reporting zone: the connection's zone is set to it when
// connecting, and deals are bucketed from their instants here.
import { dayIn, decimalString } from "@backcast/connectors-sdk";
import { crmContactDaily, crmDeals, crmPipelines } from "@backcast/db";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";
import { defineWhMapping } from "../wh.ts";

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
  /** The day of its last change: where raw keeps it. */
  date: z.iso.date(),
  dealId: z.string().regex(/^[0-9]{1,30}$/),
  /** When it last changed: the record's instant. */
  happenedAt: instant,
  /** When it was created: the day it counts as created on. */
  createdAt: instant,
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
            createdAt: new Date(row.createdAt),
            reportDate: dayIn(row.createdAt, ctx.reportTz),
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
