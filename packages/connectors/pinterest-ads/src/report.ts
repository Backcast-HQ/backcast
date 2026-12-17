// Pinterest's asynchronous reports: POST the request, poll its token until the report is built, then
// fetch the file from the signed link Pinterest gives. The synchronous analytics endpoints reach
// only 90 days back; a report reaches 914, so the backfill can load a year.

import { addDays, type DateWindow, daysBetween, TransientError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { apiUrl, type CallContext, pinterestGet, send } from "./client.ts";

/** Pinterest's cap on one daily report's range. */
export const MAX_DAYS_PER_REPORT = 186;
/** How long to wait for one report before giving up this attempt; the retry asks again. */
export const REPORT_TIMEOUT_MS = 10 * 60_000;

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** The report levels this connector reads. An ad is a "pin promotion" in Pinterest's reports. */
export const LEVELS = {
  campaign: "CAMPAIGN",
  adGroup: "AD_GROUP",
  ad: "PIN_PROMOTION",
} as const;
export type Level = keyof typeof LEVELS;

/**
 * Which zone the report's days are in. The ad account's own zone where it has one; Pinterest's
 * (UTC) where it hasn't, since asking for the account's zone then fails the request.
 */
export type ReportingZone = "AD_ACCOUNT_TIME_ZONE" | "PINTEREST_TIME_ZONE";

export function reportingZone(accountTimeZone: string): ReportingZone {
  return accountTimeZone === "UTC" ? "PINTEREST_TIME_ZONE" : "AD_ACCOUNT_TIME_ZONE";
}

/** A window cut into spans one report accepts, oldest first. */
export function spans(window: DateWindow): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = addDays(from, MAX_DAYS_PER_REPORT - 1);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

/**
 * The request body for one report. Attribution is Ads Manager's default, written out so it can't
 * drift: 30 days after a click, 30 after an engagement (a save, a close-up), 1 after a view, each
 * conversion dated on the day of the ad action.
 */
export function reportBody(
  level: Level,
  columns: readonly string[],
  span: DateWindow,
  zone: ReportingZone,
) {
  return {
    start_date: span.from,
    end_date: span.to,
    granularity: "DAY",
    level: LEVELS[level],
    columns,
    click_window_days: 30,
    engagement_window_days: 30,
    view_window_days: 1,
    conversion_report_time: "TIME_OF_AD_ACTION",
    reporting_timezone: zone,
    report_format: "JSON",
  };
}

const created = z.object({
  token: z.string().min(1),
  report_status: z.string().optional(),
});
const status = z.object({
  report_status: z.string(),
  url: z.string().nullable().optional(),
});

/**
 * The report file's records. Pinterest's JSON report groups rows under each entity's id
 * (`{"<id>": [row, ...]}`); a plain array of rows is taken too.
 */
export function reportRecords(file: unknown): unknown[] {
  if (Array.isArray(file)) return file;
  const grouped = z.record(z.string(), z.array(z.unknown())).parse(file ?? {});
  return Object.values(grouped).flat();
}

/** Every record of one report over one span. */
export async function readReportSpan(
  ctx: CallContext,
  adAccountId: string,
  body: ReturnType<typeof reportBody>,
  sleep: Sleep = realSleep,
  now: () => number = Date.now,
): Promise<unknown[]> {
  const path = `/ad_accounts/${adAccountId}/reports`;
  const { token } = created.parse(await send(ctx, apiUrl(path), { method: "POST", body }));
  const started = now();
  for (let attempt = 0; ; attempt++) {
    const s = status.parse(await pinterestGet(ctx, path, { token }));
    if (s.report_status === "FINISHED") {
      if (!s.url) throw new TransientError("Pinterest finished a report without a link to it");
      return reportRecords(await send(ctx, s.url, { auth: false }));
    }
    if (s.report_status !== "IN_PROGRESS") {
      // Failed, called off, expired or unknown: the retry asks for a new report.
      throw new TransientError(`Pinterest report ${s.report_status}`);
    }
    if (now() - started > REPORT_TIMEOUT_MS) {
      throw new TransientError("Pinterest report didn't finish in time");
    }
    await sleep(Math.min(2_000 * 2 ** attempt, 30_000), ctx.signal);
  }
}

/** Every record of a daily report over a window, one report per span. */
export async function readReport(
  ctx: CallContext,
  adAccountId: string,
  level: Level,
  columns: readonly string[],
  window: DateWindow,
  zone: ReportingZone,
  sleep: Sleep = realSleep,
): Promise<unknown[]> {
  const records: unknown[] = [];
  for (const span of spans(window)) {
    const body = reportBody(level, columns, span, zone);
    records.push(...(await readReportSpan(ctx, adAccountId, body, sleep)));
  }
  return records;
}
