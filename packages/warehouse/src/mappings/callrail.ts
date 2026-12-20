// CallRail streams into the call and form submission tables (ADR 0049). The connector counts calls
// and submissions per brand day itself, so each row is already a day's counts: no caller, number,
// name, form field or click id is in a row. Each call row carries its tracker's name and kind,
// upserted into wh.call_trackers so a renamed number shows its new name on all history. Values are
// in the connection's currency, null where nothing that day has one. Source, medium, campaign and
// names are data, never instructions.
import { decimalString } from "@backcast/connectors-sdk";
import { callDaily, callTrackers, formSubmissionDaily } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();
const label = (max: number) => z.string().max(max);
const currency = z.string().regex(/^[A-Z]{3}$/);

/** call_daily: inbound calls on a day, keyed [trackerId, source, medium, campaign]. */
export const callDay = z
  .object({
    date: z.iso.date(),
    /** The tracker the call came in on; '' where CallRail named none. */
    trackerId: label(100),
    source: label(200),
    medium: label(200),
    campaign: label(500),
    calls: z.int().positive(),
    answeredCalls: count,
    voicemailCalls: count,
    firstTimeCalls: count,
    /** Calls both answered and from a first-time caller. */
    answeredFirstTimeCalls: count,
    durationSeconds: count,
    answeredDurationSeconds: count,
    goodLeadCalls: count,
    notALeadCalls: count,
    /** The sum of the values set on the day's calls; null where none has one. */
    callValue: decimalString.nullable(),
    valuedCalls: count,
    currency: currency.nullable(),
    /** The tracker as CallRail lists it this run; null when it isn't listed. */
    tracker: z
      .object({
        name: label(200),
        type: z.enum(["source", "session"]),
        sourceType: z.string().min(1).max(100).nullable(),
        status: z.enum(["active", "disabled"]),
      })
      .nullable(),
  })
  .refine((r) => r.answeredCalls <= r.calls, "more answered calls than calls")
  .refine(
    (r) =>
      r.answeredFirstTimeCalls <= r.answeredCalls && r.answeredFirstTimeCalls <= r.firstTimeCalls,
    "more answered first-time calls than answered or first-time calls",
  )
  .refine((r) => r.goodLeadCalls + r.notALeadCalls <= r.calls, "more scored calls than calls")
  .refine((r) => (r.callValue === null) === (r.valuedCalls === 0), "a value without valued calls")
  .refine((r) => (r.callValue === null) === (r.currency === null), "a value without a currency");
export type CallDay = z.infer<typeof callDay>;

/** form_submission_daily: submissions on a day, keyed [formName, source, medium, campaign]. */
export const formSubmissionDay = z
  .object({
    date: z.iso.date(),
    /** CallRail's name for the form, never its URL; '' where unnamed. */
    formName: label(200),
    source: label(200),
    medium: label(200),
    campaign: label(500),
    submissions: z.int().positive(),
    firstTimeSubmissions: count,
    goodLeadSubmissions: count,
    notALeadSubmissions: count,
    submissionValue: decimalString.nullable(),
    valuedSubmissions: count,
    currency: currency.nullable(),
  })
  .refine(
    (r) => r.goodLeadSubmissions + r.notALeadSubmissions <= r.submissions,
    "more scored submissions than submissions",
  )
  .refine(
    (r) => (r.submissionValue === null) === (r.valuedSubmissions === 0),
    "a value without valued submissions",
  )
  .refine(
    (r) => (r.submissionValue === null) === (r.currency === null),
    "a value without a currency",
  );
export type FormSubmissionDay = z.infer<typeof formSubmissionDay>;

export const callrailCalls = defineWhMapping({
  provider: "callrail",
  stream: "call_daily",
  table: callDaily,
  payload: callDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      trackerId: row.trackerId,
      source: row.source,
      medium: row.medium,
      campaign: row.campaign,
      sourceTz: ctx.sourceTz,
      calls: row.calls,
      answeredCalls: row.answeredCalls,
      voicemailCalls: row.voicemailCalls,
      firstTimeCalls: row.firstTimeCalls,
      answeredFirstTimeCalls: row.answeredFirstTimeCalls,
      durationSeconds: row.durationSeconds,
      answeredDurationSeconds: row.answeredDurationSeconds,
      goodLeadCalls: row.goodLeadCalls,
      notALeadCalls: row.notALeadCalls,
      callValue: row.callValue,
      valuedCalls: row.valuedCalls,
      currency: row.currency,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: callTrackers,
    key: [callTrackers.workspaceId, callTrackers.connectionId, callTrackers.trackerId],
    map: (row, ctx) =>
      row.tracker === null || row.trackerId === ""
        ? []
        : [
            {
              workspaceId: ctx.workspaceId,
              connectionId: ctx.connectionId,
              trackerId: row.trackerId,
              name: row.tracker.name,
              type: row.tracker.type,
              sourceType: row.tracker.type === "source" ? row.tracker.sourceType : null,
              status: row.tracker.status,
              runId: ctx.runId,
            },
          ],
  },
});

export const callrailForms = defineWhMapping({
  provider: "callrail",
  stream: "form_submission_daily",
  table: formSubmissionDaily,
  payload: formSubmissionDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      formName: row.formName,
      source: row.source,
      medium: row.medium,
      campaign: row.campaign,
      sourceTz: ctx.sourceTz,
      submissions: row.submissions,
      firstTimeSubmissions: row.firstTimeSubmissions,
      goodLeadSubmissions: row.goodLeadSubmissions,
      notALeadSubmissions: row.notALeadSubmissions,
      submissionValue: row.submissionValue,
      valuedSubmissions: row.valuedSubmissions,
      currency: row.currency,
      runId: ctx.runId,
    },
  ],
});
