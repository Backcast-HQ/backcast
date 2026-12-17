// Daily stats from Snap's synchronous stats endpoint: `GET /adaccounts/{id}/stats` at DAY
// granularity, broken down by campaign, ad squad or ad. Snap wants each span's bounds on the ad
// account's own midnights, as local times with their UTC offset, and a span of at most 31 days.
// A breakdown too large to send at once (E9001) is split in half and asked again.

import { addDays, type DateWindow, daysBetween } from "@backcast/connectors-sdk";
import { z } from "zod";
import { apiUrl, type CallContext, snapchatGet, TooLargeError } from "./client.ts";

export const MAX_DAYS_PER_REQUEST = 31;

export const LEVELS = ["campaign", "adsquad", "ad"] as const;
export type Level = (typeof LEVELS)[number];

/** The window cut into spans of at most 31 days. */
export function spans(window: DateWindow, days = MAX_DAYS_PER_REQUEST): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = addDays(from, days - 1);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

/** A zone's UTC offset at an instant, as "+HH:MM". */
function offsetAt(instant: Date, timeZone: string): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")?.value;
  const match = /GMT([+-]\d{2}:\d{2})?/.exec(name ?? "");
  return match?.[1] ?? "+00:00";
}

/**
 * Midnight starting a day in a zone, as Snap takes it: `2026-11-01T00:00:00-07:00`. The offset is
 * the one in force at that midnight, so a span over a clock change still starts and ends on days.
 */
export function localMidnight(date: string, timeZone: string): string {
  const guess = new Date(`${date}T00:00:00Z`);
  const first = offsetAt(guess, timeZone);
  const offset = offsetAt(new Date(`${date}T00:00:00${first}`), timeZone);
  return `${date}T00:00:00${offset}`;
}

/** The query for one span: its days, every field asked for, and the attribution spelled out. */
export function statsParams(
  level: Level,
  fields: readonly string[],
  span: DateWindow,
  timeZone: string,
): Record<string, string> {
  return {
    granularity: "DAY",
    breakdown: level,
    fields: fields.join(","),
    start_time: localMidnight(span.from, timeZone),
    // The end is exclusive: the midnight after the span's last day.
    end_time: localMidnight(addDays(span.to, 1), timeZone),
    // Ads Manager's defaults, written out so they can't drift: 28 days after a swipe up, 1 day
    // after a view, each conversion dated on the day of the ad it followed.
    swipe_up_attribution_window: "28_DAY",
    view_attribution_window: "1_DAY",
    action_report_time: "impression",
    omit_empty: "true",
  };
}

const day = z.object({
  start_time: z.string().regex(/^\d{4}-\d{2}-\d{2}T/),
  stats: z.record(z.string(), z.unknown()).default({}),
});
const entity = z.object({ id: z.string().min(1), timeseries: z.array(day).default([]) });
const statsResponse = z.object({
  timeseries_stats: z
    .array(
      z.object({
        timeseries_stat: z.object({
          breakdown_stats: z.record(z.string(), z.array(entity)).default({}),
        }),
      }),
    )
    .default([]),
});

/** One entity's day: its id, the local date its period starts on, and its stats by field. */
export interface StatsRecord {
  id: string;
  date: string;
  stats: Record<string, unknown>;
}

/** Every entity-day in one stats response at one level. */
export function statsRecords(body: unknown, level: Level): StatsRecord[] {
  const out: StatsRecord[] = [];
  for (const item of statsResponse.parse(body).timeseries_stats) {
    for (const e of item.timeseries_stat.breakdown_stats[level] ?? []) {
      for (const d of e.timeseries) {
        // A DAY period starts on the account's own midnight, written with its offset, so the
        // local date is the text before the T.
        out.push({ id: e.id, date: d.start_time.slice(0, 10), stats: d.stats });
      }
    }
  }
  return out;
}

/** One span's records, halving the span while Snap says the answer is too large. */
async function readSpan(
  ctx: CallContext,
  adAccountId: string,
  level: Level,
  fields: readonly string[],
  span: DateWindow,
  timeZone: string,
): Promise<StatsRecord[]> {
  const url = apiUrl(
    `/adaccounts/${adAccountId}/stats`,
    statsParams(level, fields, span, timeZone),
  );
  try {
    return statsRecords(await snapchatGet(ctx, url), level);
  } catch (error) {
    const days = daysBetween(span.from, span.to) + 1;
    if (!(error instanceof TooLargeError) || days === 1) throw error;
    const half = Math.floor(days / 2);
    const first = { from: span.from, to: addDays(span.from, half - 1) };
    const second = { from: addDays(span.from, half), to: span.to };
    return [
      ...(await readSpan(ctx, adAccountId, level, fields, first, timeZone)),
      ...(await readSpan(ctx, adAccountId, level, fields, second, timeZone)),
    ];
  }
}

/** Every entity-day over a window, one level, the fields asked for. */
export async function readStats(
  ctx: CallContext,
  adAccountId: string,
  level: Level,
  fields: readonly string[],
  window: DateWindow,
  timeZone: string,
): Promise<StatsRecord[]> {
  const out: StatsRecord[] = [];
  for (const span of spans(window)) {
    out.push(...(await readSpan(ctx, adAccountId, level, fields, span, timeZone)));
  }
  return out;
}
