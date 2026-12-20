// The CallRail connector (ADR 0049): a company's inbound calls and form submissions, counted per
// brand day by tracker, source, medium and campaign (and form name), with how many were answered,
// first-time, scored and valued. CallRail is its own source: nothing here is added to GA4's key
// events, HubSpot's contacts or an ad platform's leads. Counts, never a record per call: no caller
// number, name, recording, transcript or form field is kept.

import {
  addDays,
  dayIn,
  defineConnector,
  defineStream,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  connectedCompany,
  credentialsSchema,
  listAccounts,
  listCompanies,
  listOffset,
  listRelative,
  listTrackers,
  type Account,
  type Company,
  type Credentials,
} from "./client.ts";
import {
  CALL_FIELDS,
  CallCounter,
  callDayRow,
  FORM_FIELDS,
  FormCounter,
  formDayRow,
  windowParams,
  type CallDayRow,
  type FormDayRow,
} from "./rows.ts";

export { API_BASE, callrailError, connectedCompany, listTrackers, PAGE_SIZE } from "./client.ts";
export { CALL_FIELDS, FORM_FIELDS, instantOf, valueOf, wallTimeIn, windowParams } from "./rows.ts";
export type { CallDayRow, Credentials, FormDayRow };

const callrailId = z.string().regex(/^[A-Za-z0-9]{1,64}$/, "a CallRail id such as COM0123abcd");

export const configSchema = z.object({
  /** The CallRail account the company is in. */
  accountId: callrailId,
  /** The company the connection reports on: one brand. */
  companyId: callrailId,
  /** The currency values typed on calls are in: the brand's when connected (ADR 0049, answer 3). */
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/** CallRail keeps calls and form submissions 25 months, and refuses a range reaching further. */
export const RETENTION_MONTHS = 25;
/** Backfill reads the whole retention: 25 months at most, clipped to the first day still kept. */
export const BACKFILL_DAYS = 762;

/** The first day CallRail still keeps, counted from `today`: 25 months back, plus a day. */
export function firstKeptDay(today: DateString): DateString {
  const [y = 0, m = 1, d = 1] = today.split("-").map(Number);
  const months = y * 12 + (m - 1) - RETENTION_MONTHS;
  const year = Math.floor(months / 12);
  const month = (months % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
  return addDays(day, 1);
}

/** What reads take as now, for the retention cut. Tests pin it to their recordings' day. */
export const CLOCK = { now: (): Date => new Date() };

/** The window cut to the days CallRail still keeps; null when none of it is. */
export function keptWindow(
  window: DateWindow,
  timeZone: string,
  now = CLOCK.now(),
): DateWindow | null {
  const first = firstKeptDay(dayIn(now.toISOString(), timeZone));
  if (window.to < first) return null;
  return window.from < first ? { from: first, to: window.to } : window;
}

/** Inbound calls on the window's brand days, counted per day, tracker, source, medium, campaign. */
export async function readCalls(
  ctx: Ctx,
  window: DateWindow,
  now = CLOCK.now(),
): Promise<CallDayRow[]> {
  const { accountId, companyId, currency } = ctx.config;
  await connectedCompany(ctx, accountId, companyId);
  const kept = keptWindow(window, ctx.accountTimeZone, now);
  if (kept === null) return [];
  const trackers = await listTrackers(ctx, accountId, companyId);
  const counter = new CallCounter(kept, ctx.accountTimeZone, currency, trackers);
  for await (const raw of listRelative(
    ctx,
    `/v3/a/${encodeURIComponent(accountId)}/calls.json`,
    "calls",
    {
      company_id: companyId,
      ...windowParams(kept, ctx.accountTimeZone),
      fields: CALL_FIELDS.join(","),
    },
    "calls",
  )) {
    counter.add(raw);
  }
  return counter.rows();
}

/**
 * Form submissions on the window's brand days, counted per day, form name, source, medium and
 * campaign. Asked by date range and sorted newest first, the list stops once it passes the
 * window's first day, so it's right whether or not CallRail applies the dates (ADR 0049, answer 6).
 */
export async function readForms(
  ctx: Ctx,
  window: DateWindow,
  now = CLOCK.now(),
): Promise<FormDayRow[]> {
  const { accountId, companyId, currency } = ctx.config;
  const company = await connectedCompany(ctx, accountId, companyId);
  const kept = keptWindow(window, ctx.accountTimeZone, now);
  if (kept === null) return [];
  const counter = new FormCounter(kept, ctx.accountTimeZone, currency, company.timeZone);
  for await (const raw of listOffset(
    ctx,
    `/v3/a/${encodeURIComponent(accountId)}/form_submissions.json`,
    "form_submissions",
    {
      company_id: companyId,
      ...windowParams(kept, ctx.accountTimeZone),
      fields: FORM_FIELDS.join(","),
      sort: "submitted_at",
      order: "desc",
    },
    "form submissions",
    (item) => counter.dayOf(item) < kept.from,
  )) {
    counter.add(raw);
  }
  return counter.rows();
}

function info(company: Company, account?: Account, accounts = 1): AccountInfo {
  // An agency's companies are named by account only when the key reaches more than one.
  const where = account && accounts > 1 ? ` (${account.name})` : "";
  const off = company.status === "disabled" ? " (disabled)" : "";
  return {
    id: company.id,
    name: `${company.name}${where}${off}`,
    // The connection takes the brand's reporting zone: every day is the brand's (ADR 0049).
    timeZone: null,
    // CallRail gives values no currency: the connection takes the brand's (ADR 0049, answer 3).
    currency: null,
    parentId: company.accountId,
  };
}

const MEASURES_CALLS = [
  "calls",
  "answeredCalls",
  "voicemailCalls",
  "firstTimeCalls",
  "durationSeconds",
  "answeredDurationSeconds",
  "goodLeadCalls",
  "notALeadCalls",
  "callValue",
  "valuedCalls",
] as const;
const MEASURES_FORMS = [
  "submissions",
  "firstTimeSubmissions",
  "goodLeadSubmissions",
  "notALeadSubmissions",
  "submissionValue",
  "valuedSubmissions",
] as const;

export const connector = defineConnector<Config, Credentials>({
  id: "callrail",
  name: "CallRail",
  sdkVersion: 1,
  api: {
    version: "v3",
    sunsetsOn: null,
    docsUrl: "https://apidocs.callrail.com/",
  },
  configSchema,
  credentialsSchema,
  // 1,000 requests an hour per CallRail account, shared by every integration on it (ADR 0049).
  rateLimit: { concurrency: 1, requestsPerMinute: 16, sharedBy: "account" },

  async check(ctx) {
    await connectedCompany(ctx, ctx.config.accountId, ctx.config.companyId);
    return { ok: true };
  },

  describeAccount: async (ctx) =>
    info(await connectedCompany(ctx, ctx.config.accountId, ctx.config.companyId)),

  // Every company in every account the key reaches: an agency account holds one per client.
  listAccounts: async (ctx: AccountContext<Credentials>) => {
    const accounts = await listAccounts(ctx);
    const found: AccountInfo[] = [];
    for (const account of accounts) {
      for (const company of await listCompanies(ctx, account.id)) {
        found.push(info(company, account, accounts.length));
      }
    }
    return found;
  },

  streams: [
    defineStream<Config, Credentials, CallDayRow>({
      name: "call_daily",
      grain: "day",
      timeZone: "account",
      // Teams score calls and set values days later, and CallRail can mark them spam: re-reading
      // ADR 0002's 60 days keeps recent days current. Older days keep what they had.
      restatementWindowDays: 60,
      backfillDays: BACKFILL_DAYS,
      rowSchema: callDayRow,
      measures: MEASURES_CALLS,
      key: ["trackerId", "source", "medium", "campaign"],
      read: async (ctx, { window }) => ({ rows: await readCalls(ctx, window), cursor: null }),
    }),
    defineStream<Config, Credentials, FormDayRow>({
      name: "form_submission_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 60,
      backfillDays: BACKFILL_DAYS,
      rowSchema: formDayRow,
      measures: MEASURES_FORMS,
      key: ["formName", "source", "medium", "campaign"],
      read: async (ctx, { window }) => ({ rows: await readForms(ctx, window), cursor: null }),
    }),
  ],
});
