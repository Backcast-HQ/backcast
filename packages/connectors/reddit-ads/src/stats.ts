// Daily metrics from Reddit's report endpoint: `POST /ad_accounts/{id}/reports`, broken down by
// date and by campaign, ad group or ad, with the ad account's own time zone naming the days. Each
// span's bounds are its local midnights, sent as UTC instants, which Reddit wants on whole hours;
// a span is at most 31 days. A report runs over pages, each the same body sent to the next URL.

import { addDays, type DateWindow, daysBetween } from "@backcast/connectors-sdk";
import { z } from "zod";
import { API_BASE, apiUrl, type CallContext, redditCall } from "./client.ts";

export const MAX_DAYS_PER_REQUEST = 31;

export const LEVELS = ["campaign", "ad_group", "ad"] as const;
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

/** A zone's UTC offset at an instant, in minutes east of UTC. */
function offsetMinutes(instant: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")?.value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? "");
  if (!match) return 0;
  const [, sign, h = "0", m = "0"] = match;
  return (sign === "-" ? -1 : 1) * (Number(h) * 60 + Number(m));
}

/**
 * Midnight starting a day in a zone, as a UTC instant on the hour: `2026-11-01T06:00:00Z` for
 * Denver. Reddit refuses bounds with minutes, so a zone whose offset isn't whole hours (India's)
 * rounds down to the hour before; the date breakdown still names each day in the account's zone.
 */
export function localMidnightUtc(date: string, timeZone: string): string {
  const guess = new Date(`${date}T00:00:00Z`);
  const first = offsetMinutes(guess, timeZone);
  const offset = offsetMinutes(new Date(guess.getTime() - first * 60_000), timeZone);
  const instant = new Date(guess.getTime() - offset * 60_000);
  instant.setUTCMinutes(0, 0, 0);
  return instant.toISOString().replace(".000Z", "Z");
}

/** The breakdown a level reads by, beside the date. */
const BREAKDOWN: Readonly<Record<Level, string>> = {
  campaign: "campaign_id",
  ad_group: "ad_group_id",
  ad: "ad_id",
};

/** The body for one span: its days, every field asked for, by date and the level's id. */
export function reportBody(
  level: Level,
  fields: readonly string[],
  span: DateWindow,
  timeZone: string,
): { data: Record<string, unknown> } {
  return {
    data: {
      starts_at: localMidnightUtc(span.from, timeZone),
      // The end is exclusive: the midnight after the span's last day.
      ends_at: localMidnightUtc(addDays(span.to, 1), timeZone),
      breakdowns: ["date", BREAKDOWN[level]],
      fields: fields.map((f) => f.toUpperCase()),
      time_zone_id: timeZone,
    },
  };
}

const metric = z.record(z.string(), z.unknown());
const reportResponse = z.object({
  data: z.object({ metrics: z.array(metric).default([]) }).default({ metrics: [] }),
  pagination: z.object({ next_url: z.string().nullish() }).nullish(),
});

/** One entity's day: its id, the local date, and its metrics by field (lower case). */
export interface StatsRecord {
  id: string;
  date: string;
  stats: Record<string, unknown>;
}

/** Every entity-day in one report page at one level. */
export function statsRecords(body: unknown, level: Level): StatsRecord[] {
  const key = BREAKDOWN[level];
  const out: StatsRecord[] = [];
  for (const row of reportResponse.parse(body).data.metrics) {
    const id = row[key];
    const date = row.date;
    if ((typeof id !== "string" && typeof id !== "number") || typeof date !== "string") {
      throw new Error(`Reddit report row has no ${key} or date`);
    }
    if (!/^\d{4}-\d{2}-\d{2}/.test(date)) throw new Error(`Reddit report date: ${date}`);
    out.push({ id: String(id), date: date.slice(0, 10), stats: row });
  }
  return out;
}

/** Every entity-day over a window, one level, the fields asked for, page by page. */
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
    const body = reportBody(level, fields, span, timeZone);
    let url: string | undefined = apiUrl(`/ad_accounts/${adAccountId}/reports`);
    while (url) {
      const got = await redditCall(ctx, url, body);
      out.push(...statsRecords(got, level));
      const next = reportResponse.parse(got).pagination?.next_url;
      // Only a next page on Reddit's own Ads API host is asked for, so the token goes nowhere else.
      url = next && next.startsWith(`${API_BASE}/`) ? next : undefined;
    }
  }
  return out;
}
