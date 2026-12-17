// Daily metrics from Criteo's statistics endpoint: `POST /statistics/report`, by day and by
// campaign or ad set, for one advertiser, in the time zone and currency the connection asks for.
// Criteo computes both on its side, so the days are the connection's own days and the amounts are
// in its currency. Each request spans at most 31 days, well inside Criteo's 100,000 rows.

import { addDays, type DateWindow, daysBetween } from "@backcast/connectors-sdk";
import { z } from "zod";
import { type CallContext, criteoCall } from "./client.ts";

export const MAX_DAYS_PER_REQUEST = 31;

export const LEVELS = ["campaign", "ad_set"] as const;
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

/** The dimensions a level reads by: ids and names together, so no list call is needed. */
const DIMENSIONS: Readonly<Record<Level, readonly string[]>> = {
  campaign: ["CampaignId", "Campaign", "Day"],
  ad_set: ["CampaignId", "Campaign", "AdsetId", "Adset", "Day"],
};

export interface ReportOptions {
  advertiserId: string;
  currency: string;
  timeZone: string;
}

/** The body for one span: its days (both ends included), every metric asked for, as JSON. */
export function reportBody(
  level: Level,
  metrics: readonly string[],
  span: DateWindow,
  options: ReportOptions,
): Record<string, unknown> {
  return {
    advertiserIds: options.advertiserId,
    startDate: span.from,
    endDate: span.to,
    format: "json",
    dimensions: [...DIMENSIONS[level]],
    metrics: [...metrics],
    currency: options.currency,
    timezone: options.timeZone,
  };
}

const cell = z.union([z.string(), z.number()]).nullish();
const reportResponse = z.object({ Rows: z.array(z.record(z.string(), cell)).default([]) });

/** One entity's day: its ids and names, the day, and its metrics by Criteo's name. */
export interface StatsRecord {
  campaignId: string;
  campaignName: string | null;
  adSetId: string | null;
  adSetName: string | null;
  date: string;
  stats: Record<string, string | number | null | undefined>;
}

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

/** Every entity-day in one report at one level. */
export function statsRecords(body: unknown, level: Level): StatsRecord[] {
  const out: StatsRecord[] = [];
  for (const row of reportResponse.parse(body).Rows) {
    const campaignId = text(row.CampaignId);
    const day = text(row.Day);
    const adSetId = level === "ad_set" ? text(row.AdsetId) : null;
    if (!campaignId || !day || (level === "ad_set" && !adSetId)) {
      throw new Error(
        `Criteo report row has no ${level === "ad_set" ? "AdsetId, " : ""}CampaignId or Day`,
      );
    }
    // A day as "2026-11-10", or with a time after it.
    if (!/^\d{4}-\d{2}-\d{2}/.test(day)) throw new Error(`Criteo report day: ${day}`);
    out.push({
      campaignId,
      campaignName: text(row.Campaign),
      adSetId,
      adSetName: level === "ad_set" ? text(row.Adset) : null,
      date: day.slice(0, 10),
      stats: row,
    });
  }
  return out;
}

/** Every entity-day over a window at one level, the metrics asked for, span by span. */
export async function readStats(
  ctx: CallContext,
  level: Level,
  metrics: readonly string[],
  window: DateWindow,
  options: ReportOptions,
): Promise<StatsRecord[]> {
  const out: StatsRecord[] = [];
  for (const span of spans(window)) {
    const got = await criteoCall(
      ctx,
      "/statistics/report",
      reportBody(level, metrics, span, options),
    );
    out.push(...statsRecords(got, level));
  }
  return out;
}
