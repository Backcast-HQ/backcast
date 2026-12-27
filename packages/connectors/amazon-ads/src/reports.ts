// Amazon's Reporting API v3 is asynchronous: a report is asked for (POST /reporting/reports),
// polled until it's COMPLETED, then downloaded from the S3 link it names, as gzipped JSON.
//
// Amazon refuses a request identical to one it's still holding (HTTP 425) and names that report
// in the refusal, so asking again is safe: a run that gave up waiting, or a second stream asking
// for the same report, picks up the one already being made rather than starting another.

import {
  addDays,
  type DateWindow,
  daysBetween,
  PermanentError,
  TransientError,
} from "@backcast/connectors-sdk";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { adsHeaders, adsJson, amazonError, type CallContext, parseExact, send } from "./client.ts";

/** Amazon's ceiling on one daily report's range. */
export const MAX_REPORT_DAYS = 31;

export const CREATE_TYPE = "application/vnd.createasyncreportrequest.v3+json";

/** The Ads API base for a call, and the profile it's scoped to. */
export interface ReportTarget {
  api: string;
  profileId: string;
}

export interface ReportSpec {
  /** spCampaigns, spTargeting, spSearchTerm. */
  reportTypeId: string;
  groupBy: readonly string[];
  columns: readonly string[];
  filters?: readonly { field: string; values: readonly string[] }[];
}

/** Waits between polls, in seconds. Then the run gives up and the next one asks again. */
export const POLL_DELAYS: readonly number[] = [2, 4, 8, 15, 30, 60, 60, 60, 60, 60, 60, 60, 60];

export type Sleep = (seconds: number, signal: AbortSignal) => Promise<void>;

const realSleep: Sleep = (seconds, signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, seconds * 1000);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** A window cut into ranges Amazon accepts, oldest first. */
export function reportSpans(window: DateWindow): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = addDays(from, MAX_REPORT_DAYS - 1);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

const status = z.object({
  reportId: z.string().min(1),
  status: z.string(),
  url: z.string().nullish(),
  failureReason: z.string().nullish(),
});

const DUPLICATE = /duplicate of\s*:?\s*([0-9a-f-]{36})/i;

/** The report's body, named for what it holds so an identical ask is recognized as one. */
export function reportRequest(spec: ReportSpec, span: DateWindow) {
  return {
    name: `Backcast ${spec.reportTypeId} ${spec.groupBy.join("+")} ${span.from} ${span.to}`,
    startDate: span.from,
    endDate: span.to,
    configuration: {
      adProduct: "SPONSORED_PRODUCTS",
      groupBy: spec.groupBy,
      columns: spec.columns,
      ...(spec.filters ? { filters: spec.filters } : {}),
      reportTypeId: spec.reportTypeId,
      timeUnit: "DAILY",
      format: "GZIP_JSON",
    },
  };
}

/** Asks for a report, or finds the identical one Amazon is already making. Its id. */
export async function createReport(
  ctx: CallContext,
  target: ReportTarget,
  spec: ReportSpec,
  span: DateWindow,
): Promise<string> {
  const res = await send(
    ctx,
    new Request(`${target.api}/reporting/reports`, {
      method: "POST",
      headers: {
        ...adsHeaders(ctx, target.profileId),
        "Content-Type": CREATE_TYPE,
        Accept: CREATE_TYPE,
      },
      body: JSON.stringify(reportRequest(spec, span)),
      signal: ctx.signal,
    }),
  );
  const text = await res.text();
  if (res.status === 425) {
    const id = DUPLICATE.exec(text)?.[1];
    if (id) return id;
  }
  if (!res.ok) throw amazonError(res.status, text, res.headers.get("retry-after"));
  try {
    return status.pick({ reportId: true }).parse(JSON.parse(text)).reportId;
  } catch {
    throw new TransientError(`Amazon Ads answered a report request with ${res.status} and no id`);
  }
}

/** Polls a report until it's done; its download link. */
export async function awaitReport(
  ctx: CallContext,
  target: ReportTarget,
  reportId: string,
  sleep: Sleep = realSleep,
): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    const { body } = await adsJson(
      ctx,
      new Request(`${target.api}/reporting/reports/${encodeURIComponent(reportId)}`, {
        headers: adsHeaders(ctx, target.profileId),
        signal: ctx.signal,
      }),
    );
    const report = status.parse(body);
    if (report.status === "COMPLETED") {
      if (!report.url) throw new TransientError(`Amazon report ${reportId} has no link yet`);
      return report.url;
    }
    if (report.status === "FAILED") {
      throw new PermanentError(
        `Amazon report ${reportId} failed: ${(report.failureReason ?? "no reason given").slice(0, 300)}`,
      );
    }
    const delay = POLL_DELAYS[attempt];
    if (delay === undefined) {
      // Amazon can take hours on a busy day. The next run asks again and gets this same report.
      throw new TransientError(`Amazon report ${reportId} is still ${report.status}`);
    }
    await sleep(delay, ctx.signal);
  }
}

/** The most a report may inflate to: far past any real report, short of exhausting memory. */
const MAX_REPORT_BYTES = 512 * 1024 * 1024;

/**
 * Gunzips a body when it's gzip (its magic bytes); a body already inflated passes through. A body
 * that inflates past `limit` is refused rather than inflated in full.
 */
export function inflate(bytes: Uint8Array, limit = MAX_REPORT_BYTES): string {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  let out: Buffer;
  try {
    out = gunzipSync(bytes, { maxOutputLength: limit });
  } catch (error) {
    if (error instanceof RangeError) {
      throw new PermanentError(`Amazon report inflates past ${limit} bytes`);
    }
    throw new TransientError("Amazon report download isn't valid gzip");
  }
  return new TextDecoder().decode(out);
}

/**
 * The report's records. The link is a signed S3 URL: it's fetched with no Amazon headers (S3
 * refuses a second authorization), and it may carry its signature, so it's never logged.
 */
export async function downloadReport(
  ctx: CallContext,
  url: string,
  exact: readonly string[],
): Promise<unknown[]> {
  const res = await send(ctx, new Request(url, { signal: ctx.signal }));
  if (!res.ok) {
    // An expired link is asked for again on the next run.
    if (res.status === 403 || res.status >= 500) {
      throw new TransientError(`Amazon report download returned ${res.status}`);
    }
    throw new PermanentError(`Amazon report download returned ${res.status}`);
  }
  const text = inflate(new Uint8Array(await res.arrayBuffer()));
  let records: unknown;
  try {
    records = parseExact(text, exact);
  } catch {
    throw new TransientError("Amazon report download isn't JSON");
  }
  return z.array(z.unknown()).parse(records);
}

/** Every record of a report over a window, one report per range Amazon accepts. */
export async function readReport(
  ctx: CallContext,
  target: ReportTarget,
  spec: ReportSpec,
  window: DateWindow,
  exact: readonly string[],
  sleep?: Sleep,
): Promise<unknown[]> {
  const records: unknown[] = [];
  for (const span of reportSpans(window)) {
    const id = await createReport(ctx, target, spec, span);
    const url = await awaitReport(ctx, target, id, sleep);
    records.push(...(await downloadReport(ctx, url, exact)));
  }
  return records;
}
