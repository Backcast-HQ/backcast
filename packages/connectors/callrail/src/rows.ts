// CallRail's calls and form submissions, counted per brand day in memory (ADR 0049). Only the
// fields counted are read out of each body: the caller's number and name, the recording, form
// fields, emails, click ids, keywords and URLs are never copied into a row or a log, so nothing
// personal reaches raw.

import {
  addDecimals,
  dayIn,
  PermanentError,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import type { Tracker } from "./client.ts";

const count = z.int().nonnegative();
const currency = z.string().regex(/^[A-Z]{3}$/);
const decimal = z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/);

/** call_daily: inbound calls on a brand day, keyed [trackerId, source, medium, campaign]. */
export const callDayRow = z.object({
  date: z.iso.date(),
  trackerId: z.string().max(100),
  source: z.string().max(200),
  medium: z.string().max(200),
  campaign: z.string().max(500),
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
  callValue: decimal.nullable(),
  valuedCalls: count,
  currency: currency.nullable(),
  tracker: z
    .object({
      name: z.string().max(200),
      type: z.enum(["source", "session"]),
      sourceType: z.string().min(1).max(100).nullable(),
      status: z.enum(["active", "disabled"]),
    })
    .nullable(),
});
export type CallDayRow = z.infer<typeof callDayRow>;

/** form_submission_daily: submissions on a brand day, keyed [formName, source, medium, campaign]. */
export const formDayRow = z.object({
  date: z.iso.date(),
  formName: z.string().max(200),
  source: z.string().max(200),
  medium: z.string().max(200),
  campaign: z.string().max(500),
  submissions: z.int().positive(),
  firstTimeSubmissions: count,
  goodLeadSubmissions: count,
  notALeadSubmissions: count,
  submissionValue: decimal.nullable(),
  valuedSubmissions: count,
  currency: currency.nullable(),
});
export type FormDayRow = z.infer<typeof formDayRow>;

/** The fields asked of calls beyond the defaults, and nothing more (ADR 0049). */
export const CALL_FIELDS = [
  "first_call",
  "source",
  "medium",
  "campaign",
  "tracker_id",
  "company_id",
  "lead_status",
  "value",
] as const;
/** The fields asked of form submissions beyond the defaults. */
export const FORM_FIELDS = ["form_name", "lead_status", "value"] as const;

const text = z.string().nullable().optional();
const flag = z.boolean().nullable().optional();
const money = z.union([z.number(), z.string()]).nullable().optional();
const anyId = z.union([z.string(), z.number()]).nullable().optional();

/** What a call is read for; every other field CallRail sends stays in the body and is dropped. */
const callBody = z
  .object({
    id: z.union([z.string(), z.number()]),
    start_time: z.string(),
    answered: flag,
    voicemail: flag,
    direction: text,
    duration: z.number().nullable().optional(),
    first_call: flag,
    source: text,
    medium: text,
    campaign: text,
    tracker_id: anyId,
    company_id: anyId,
    lead_status: text,
    value: money,
    spam: flag,
  })
  .loose();

const formBody = z
  .object({
    id: z.union([z.string(), z.number()]),
    submitted_at: z.string(),
    company_id: anyId,
    first_form: flag,
    form_name: text,
    source: text,
    medium: text,
    campaign: text,
    lead_status: text,
    value: money,
    spam: flag,
  })
  .loose();

const OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

/** The UTC offset of a zone at an instant, in minutes east of UTC. */
function offsetMinutes(timeZone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** The instant a wall-clock time in a zone falls on, as epoch milliseconds. */
export function wallTimeIn(wall: string, timeZone: string): number {
  const asUtc = Date.parse(`${wall}Z`);
  if (!Number.isFinite(asUtc)) throw new PermanentError("CallRail sent a time that isn't a time");
  let ms = asUtc - offsetMinutes(timeZone, asUtc) * 60_000;
  // Once more, for a wall time near a change of offset.
  ms = asUtc - offsetMinutes(timeZone, ms) * 60_000;
  return ms;
}

/** A local time as ISO 8601 with its zone's offset at that instant: `2026-03-08T00:00:00-07:00`. */
function withOffset(ms: number, timeZone: string): string {
  const offset = offsetMinutes(timeZone, ms);
  const local = new Date(ms + offset * 60_000).toISOString().slice(0, 19);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${local}${sign}${hh}:${mm}`;
}

/**
 * The `start_date` and `end_date` covering a window's brand days exactly, as date-times with
 * offsets (ADR 0049), so the account's own zone doesn't move a day's edges.
 */
export function windowParams(window: DateWindow, timeZone: string): Record<string, string> {
  return {
    start_date: withOffset(wallTimeIn(`${window.from}T00:00:00`, timeZone), timeZone),
    end_date: withOffset(wallTimeIn(`${window.to}T23:59:59`, timeZone), timeZone),
  };
}

/**
 * A CallRail timestamp as an ISO instant. One without an offset is read as wall time in
 * `fallbackZone` (a form's `submitted_at`, "server time", in the company's zone, ADR 0049).
 */
export function instantOf(raw: string, what: string, fallbackZone: string | null): string {
  const value = raw.trim();
  if (OFFSET.test(value)) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) throw new PermanentError(`CallRail sent ${what} that isn't a time`);
    return new Date(ms).toISOString();
  }
  if (fallbackZone === null) {
    throw new PermanentError(`CallRail sent ${what} without a time zone offset`);
  }
  return new Date(wallTimeIn(value.replace(" ", "T").slice(0, 19), fallbackZone)).toISOString();
}

/** A value CallRail gives as a number or a string, as an exact decimal string; null when unset. */
export function valueOf(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    // Typed integer in the reference; a fraction is kept to six places, never through a float sum.
    const text = String(Math.round(raw * 1_000_000) / 1_000_000);
    return decimal.safeParse(text).success ? text : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/^\$/, "");
    return decimal.safeParse(trimmed).success ? trimmed : null;
  }
  return null;
}

/** Free text as stored: trimmed and capped, '' where unset. */
const label = (raw: string | null | undefined, max: number) => (raw ?? "").trim().slice(0, max);

const inWindow = (day: DateString, window: DateWindow) => day >= window.from && day <= window.to;

/** Counts inbound calls per brand day, tracker, source, medium and campaign. */
export class CallCounter {
  private readonly days = new Map<string, CallDayRow>();

  constructor(
    private readonly window: DateWindow,
    private readonly timeZone: string,
    private readonly currency: string,
    private readonly trackers: ReadonlyMap<string, Tracker>,
  ) {}

  /** Adds one call from CallRail's list; outbound calls, spam and calls outside the window don't count. */
  add(raw: unknown): void {
    const parsed = callBody.safeParse(raw);
    if (!parsed.success) throw new PermanentError("CallRail answered a call in an unknown shape");
    const c = parsed.data;
    // The team calling out isn't a lead (ADR 0049).
    if (c.direction === "outbound") return;
    // Spam is left out of every count (ADR 0049, settled answer 1), when CallRail marks it here.
    if (c.spam === true) return;
    const date = dayIn(instantOf(c.start_time, "a call's start time", null), this.timeZone);
    if (!inWindow(date, this.window)) return;
    const trackerId =
      c.tracker_id === null || c.tracker_id === undefined ? "" : String(c.tracker_id);
    const source = label(c.source, 200);
    const medium = label(c.medium, 200);
    const campaign = label(c.campaign, 500);
    const key = JSON.stringify([date, trackerId, source, medium, campaign]);
    const tracker = trackerId === "" ? undefined : this.trackers.get(trackerId);
    const row = this.days.get(key) ?? {
      date,
      trackerId: trackerId.slice(0, 100),
      source,
      medium,
      campaign,
      calls: 0,
      answeredCalls: 0,
      voicemailCalls: 0,
      firstTimeCalls: 0,
      answeredFirstTimeCalls: 0,
      durationSeconds: 0,
      answeredDurationSeconds: 0,
      goodLeadCalls: 0,
      notALeadCalls: 0,
      callValue: null,
      valuedCalls: 0,
      currency: null,
      tracker: tracker
        ? {
            name: tracker.name,
            type: tracker.type,
            sourceType: tracker.sourceType,
            status: tracker.status,
          }
        : null,
    };
    const duration = Math.max(0, Math.trunc(c.duration ?? 0));
    row.calls += 1;
    row.durationSeconds += duration;
    if (c.answered === true) {
      row.answeredCalls += 1;
      row.answeredDurationSeconds += duration;
    }
    if (c.voicemail === true) row.voicemailCalls += 1;
    if (c.first_call === true) row.firstTimeCalls += 1;
    if (c.first_call === true && c.answered === true) row.answeredFirstTimeCalls += 1;
    if (c.lead_status === "good_lead") row.goodLeadCalls += 1;
    if (c.lead_status === "not_a_lead") row.notALeadCalls += 1;
    const value = valueOf(c.value);
    if (value !== null) {
      row.callValue = row.callValue === null ? value : addDecimals(row.callValue, value);
      row.valuedCalls += 1;
      row.currency = this.currency;
    }
    this.days.set(key, row);
  }

  rows(): CallDayRow[] {
    return [...this.days.values()];
  }
}

/** Counts form submissions per brand day, form name, source, medium and campaign. */
export class FormCounter {
  private readonly days = new Map<string, FormDayRow>();

  constructor(
    private readonly window: DateWindow,
    private readonly timeZone: string,
    private readonly currency: string,
    /** The company's zone, for a `submitted_at` without an offset. */
    private readonly companyZone: string | null,
  ) {}

  /** The brand day a submission falls on. */
  dayOf(raw: unknown): DateString {
    const parsed = formBody.safeParse(raw);
    if (!parsed.success) {
      throw new PermanentError("CallRail answered a form submission in an unknown shape");
    }
    return dayIn(
      instantOf(parsed.data.submitted_at, "a submission time", this.companyZone),
      this.timeZone,
    );
  }

  /** Adds one submission; spam and submissions outside the window don't count. */
  add(raw: unknown): void {
    const date = this.dayOf(raw);
    const f = formBody.parse(raw);
    if (f.spam === true || !inWindow(date, this.window)) return;
    // The form's name, never its URL, which can carry personal data in a query string.
    const formName = label(f.form_name, 200);
    const source = label(f.source, 200);
    const medium = label(f.medium, 200);
    const campaign = label(f.campaign, 500);
    const key = JSON.stringify([date, formName, source, medium, campaign]);
    const row = this.days.get(key) ?? {
      date,
      formName,
      source,
      medium,
      campaign,
      submissions: 0,
      firstTimeSubmissions: 0,
      goodLeadSubmissions: 0,
      notALeadSubmissions: 0,
      submissionValue: null,
      valuedSubmissions: 0,
      currency: null,
    };
    row.submissions += 1;
    if (f.first_form === true) row.firstTimeSubmissions += 1;
    if (f.lead_status === "good_lead") row.goodLeadSubmissions += 1;
    if (f.lead_status === "not_a_lead") row.notALeadSubmissions += 1;
    const value = valueOf(f.value);
    if (value !== null) {
      row.submissionValue =
        row.submissionValue === null ? value : addDecimals(row.submissionValue, value);
      row.valuedSubmissions += 1;
      row.currency = this.currency;
    }
    this.days.set(key, row);
  }

  rows(): FormDayRow[] {
    return [...this.days.values()];
  }
}
