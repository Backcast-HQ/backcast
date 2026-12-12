// Reading the Insights edge. A big account can make Meta refuse a page ("reduce the amount of
// data"), so the page size halves until Meta accepts it; past the smallest page, the same report
// runs as an async job, which Meta builds in the background however large it is.

import { TransientError } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  type CallContext,
  graph,
  graphPages,
  TooMuchDataError,
  type UsageGuard,
} from "./client.ts";

export const PAGE_SIZES = [500, 250, 125, 60, 25] as const;

/** How long to wait for an async report before giving up this attempt. */
const ASYNC_TIMEOUT_MS = 10 * 60_000;

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

const realSleep: Sleep = (ms, signal) =>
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

const reportRun = z.object({ report_run_id: z.string().min(1) });
const reportStatus = z.object({
  async_status: z.string(),
  async_percent_completion: z.number().optional(),
});

/**
 * Reports this process has had to run as async jobs, by account and request: a retry goes straight
 * to the job (and resumes one still running) instead of asking for every page size again.
 */
const asyncOnly = new Set<string>();
const running = new Map<string, string>();

/** Forget which reports need async jobs. Tests only. */
export function forgetAsyncReports(): void {
  asyncOnly.clear();
  running.clear();
}

/** Every row of an Insights report for an ad account. */
export async function readInsights(
  ctx: CallContext & { log: (message: string, fields?: Record<string, unknown>) => void },
  guard: UsageGuard,
  account: string,
  params: Record<string, string>,
  sleep: Sleep = realSleep,
  options: { asyncWhenEmpty?: boolean } = {},
): Promise<unknown[]> {
  const key = JSON.stringify([account, params]);
  if (!asyncOnly.has(key)) {
    for (const limit of PAGE_SIZES) {
      try {
        const rows = await graphPages(ctx, guard, `${account}/insights`, {
          ...params,
          limit: String(limit),
        });
        if (rows.length > 0 || !options.asyncWhenEmpty) return rows;
        ctx.log("meta insights empty, confirming with an async report", { account });
        return await asyncReport(ctx, guard, key, account, params, sleep);
      } catch (error) {
        if (!(error instanceof TooMuchDataError)) throw error;
        ctx.log("meta insights page too large, halving", { limit });
      }
    }
    asyncOnly.add(key);
  }
  ctx.log("meta insights running as an async report", { account });
  return asyncReport(ctx, guard, key, account, params, sleep);
}

async function asyncReport(
  ctx: CallContext,
  guard: UsageGuard,
  key: string,
  account: string,
  params: Record<string, string>,
  sleep: Sleep,
): Promise<unknown[]> {
  let id = running.get(key);
  if (id === undefined) {
    id = reportRun.parse(
      await graph(ctx, guard, `${account}/insights`, params, "POST"),
    ).report_run_id;
    running.set(key, id);
  }
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    const status = reportStatus.parse(await graph(ctx, guard, id));
    // Meta can say "Job Completed" a moment before the report is whole: wait for 100% too.
    const percent = status.async_percent_completion;
    if (status.async_status === "Job Completed" && (percent === undefined || percent >= 100)) {
      break;
    }
    if (status.async_status === "Job Failed" || status.async_status === "Job Skipped") {
      running.delete(key);
      throw new TransientError(`Meta async report ${status.async_status}`);
    }
    if (Date.now() - started > ASYNC_TIMEOUT_MS) {
      // Left in `running`, so the retry picks this job up where it is.
      throw new TransientError("Meta async report didn't finish in time");
    }
    await sleep(Math.min(2_000 * 2 ** attempt, 30_000), ctx.signal);
  }
  const rows = await graphPages(ctx, guard, `${id}/insights`, { limit: String(PAGE_SIZES[0]) });
  running.delete(key);
  return rows;
}
