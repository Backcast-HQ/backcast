// Microsoft Advertising reports: SubmitGenerateReport, then PollGenerateReport until the report is
// ready, then the zipped CSV it points at
// (https://learn.microsoft.com/en-us/advertising/guides/request-download-report).

import { PermanentError, TransientError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { type CallContext, postJson, REPORTING_API } from "./client.ts";
import { csvRecords, ReportFileError, reportText } from "./files.ts";

export type ReportType =
  | "CampaignPerformanceReportRequest"
  | "AdGroupPerformanceReportRequest"
  | "KeywordPerformanceReportRequest"
  | "SearchQueryPerformanceReportRequest"
  | "ConversionPerformanceReportRequest";

export interface ReportAccount {
  /** The account's parent customer, sent as `CustomerId`. */
  customerId: string;
  accountId: string;
}

/** Waits between polls: Microsoft suggests polling for up to an hour; a sync gives it 15 minutes. */
export const POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
export const POLL_TIMEOUT_MS = 15 * 60_000;

/** The body SubmitGenerateReport takes: a daily report over the window, as CSV without extras. */
export function reportRequest(
  type: ReportType,
  columns: readonly string[],
  accountId: string,
  window: { from: string; to: string },
): unknown {
  const day = (d: string) => {
    const [year, month, date] = d.split("-").map(Number);
    return { Day: date, Month: month, Year: year };
  };
  return {
    ReportRequest: {
      Type: type,
      ExcludeColumnHeaders: false,
      ExcludeReportFooter: true,
      ExcludeReportHeader: true,
      Format: "Csv",
      FormatVersion: "2.0",
      ReportName: `backcast ${type.replace(/ReportRequest$/, "")} ${window.from} ${window.to}`,
      // Today's partial day is asked for too; it's restated on the next run.
      ReturnOnlyCompleteData: false,
      Aggregation: "Daily",
      Columns: [...columns],
      Scope: { AccountIds: [accountId] },
      Time: { CustomDateRangeStart: day(window.from), CustomDateRangeEnd: day(window.to) },
    },
  };
}

const submitted = z.object({ ReportRequestId: z.string().min(1) });
const polled = z.object({
  ReportRequestStatus: z.object({
    ReportDownloadUrl: z.string().nullish(),
    Status: z.enum(["Pending", "Success", "Error"]),
  }),
});

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * One report's rows, as records keyed by column name. A report Microsoft says has no data (Success
 * with no download URL) is no rows. Every column asked for must be in the file's header, or the
 * report's shape has changed under the connector.
 */
export async function runReport(
  ctx: CallContext,
  account: ReportAccount,
  type: ReportType,
  columns: readonly string[],
  window: { from: string; to: string },
  opts: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<Record<string, string>[]> {
  const sleep = opts.sleep ?? ((ms: number) => wait(ms, ctx.signal));
  const now = opts.now ?? Date.now;
  const { ReportRequestId } = submitted.parse(
    await postJson(
      ctx,
      `${REPORTING_API}/GenerateReport/Submit`,
      reportRequest(type, columns, account.accountId, window),
      account,
    ),
  );
  const started = now();
  for (let attempt = 0; ; attempt++) {
    const { ReportRequestStatus: status } = polled.parse(
      await postJson(ctx, `${REPORTING_API}/GenerateReport/Poll`, { ReportRequestId }, account),
    );
    if (status.Status === "Error") {
      // Microsoft's advice is to submit the report again: the runner's retry does.
      throw new TransientError(`Microsoft Advertising couldn't build the ${type} report`);
    }
    if (status.Status === "Success") {
      if (!status.ReportDownloadUrl) return [];
      return download(ctx, status.ReportDownloadUrl, columns);
    }
    if (now() - started > POLL_TIMEOUT_MS) {
      throw new TransientError(`Microsoft Advertising's ${type} report wasn't ready in time`);
    }
    await sleep(POLL_DELAYS_MS[Math.min(attempt, POLL_DELAYS_MS.length - 1)] ?? 15_000);
  }
}

/**
 * The report file. The link is signed and lives five minutes, so it's fetched with no headers:
 * the access and developer tokens never go to the file host.
 */
async function download(
  ctx: CallContext,
  url: string,
  columns: readonly string[],
): Promise<Record<string, string>[]> {
  if (!url.startsWith("https://")) {
    throw new PermanentError("Microsoft Advertising sent a report link that isn't HTTPS");
  }
  let res: Response;
  try {
    res = await ctx.http(new Request(url, { signal: ctx.signal }));
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(
      `Microsoft Advertising's report download failed: ${(error as Error).message}`,
    );
  }
  // The link expires after five minutes, and a retry asks for the report, and a new link, again.
  if (!res.ok)
    throw new TransientError(`Microsoft Advertising's report download returned ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let records: Record<string, string>[];
  try {
    records = csvRecords(reportText(bytes));
  } catch (error) {
    if (error instanceof ReportFileError) {
      throw new TransientError(`Microsoft Advertising's report file: ${error.message}`);
    }
    throw error;
  }
  const first = records[0];
  if (first) {
    const missing = columns.filter((c) => !Object.hasOwn(first, c));
    if (missing.length > 0) {
      throw new PermanentError(
        `Microsoft Advertising's report has no ${missing.join(", ")} column: its format changed`,
      );
    }
  }
  return records;
}
