// Turns TikTok report records into stream rows. The report sends every number as a string, and "-"
// where a metric doesn't apply or an attribute can't be resolved (a deleted campaign's name).
// Counts must be whole; spend and values stay exact decimal strings.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/**
 * The report's metrics this connector asks for, by the row field each fills. Ratios TikTok also
 * offers (ctr, cpc, cpm, cost_per_conversion, complete_payment_roas) and averages
 * (value_per_complete_payment) are left out: they're wrong once two days or campaigns add up, and
 * Backcast derives them from the counts. So is reach, which isn't additive across days.
 */
export const CAMPAIGN_METRICS = {
  campaignName: "campaign_name",
  /** TRAFFIC, CONVERSIONS, LEAD_GENERATION and so on. */
  objective: "objective_type",
  impressions: "impressions",
  clicks: "clicks",
  spend: "spend",
  /** Video plays, and the 2s, 6s and 25% to 100% watch counts Ads Manager shows beside them. */
  videoPlays: "video_play_actions",
  videoWatched2s: "video_watched_2s",
  videoWatched6s: "video_watched_6s",
  videoViewsP25: "video_views_p25",
  videoViewsP50: "video_views_p50",
  videoViewsP75: "video_views_p75",
  videoViewsP100: "video_views_p100",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  follows: "follows",
} as const;

/**
 * The conversion counts the actions stream reads, each with its value where TikTok has one.
 *
 * - `complete_payment`: website purchases, the pixel's CompletePayment event. Its value is
 *   `total_complete_payment_rate`, which despite the name is a summed amount (TikTok renamed it
 *   from `time_attr_total_shopping_value`): Ads Manager's "Total purchase value (website)".
 * - `conversion`: the events each ad group optimizes for, a different event per ad group. Ads
 *   Manager's "Conversions". It has no value, and overlaps purchases when an ad group optimizes for
 *   them, so it never counts as one.
 */
export const ACTION_METRICS: Readonly<Record<string, { count: string; value?: string }>> = {
  complete_payment: { count: "complete_payment", value: "total_complete_payment_rate" },
  conversion: { count: "conversion" },
};

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  objective: z.string().optional(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency,
  videoPlays: count,
  videoWatched2s: count,
  videoWatched6s: count,
  videoViewsP25: count,
  videoViewsP50: count,
  videoViewsP75: count,
  videoViewsP100: count,
  likes: count,
  comments: count,
  shares: count,
  follows: count,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

const metricValue = z.union([z.string(), z.number()]).nullable().optional();
export const reportRecord = z.object({
  dimensions: z.object({
    // TikTok's ids run to 19 digits, past what a JS number holds exactly: only strings are taken.
    campaign_id: z.string().min(1),
    /** "2026-12-05 00:00:00": the day, in the advertiser's time zone. */
    stat_time_day: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  }),
  metrics: z.record(z.string(), metricValue).default({}),
});
export type ReportRecord = z.infer<typeof reportRecord>;

/** An attribute's text, or null for TikTok's "-" and blanks. */
export function attribute(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" || text === "-" ? null : text;
}

export function amount(value: unknown, field: string): string {
  const text = attribute(value) ?? "0";
  const parsed = decimalString.safeParse(text);
  if (!parsed.success) throw new Error(`TikTok ${field} is not a decimal: ${text}`);
  return parsed.data;
}

export function wholeCount(value: unknown, field: string): number {
  const text = attribute(value) ?? "0";
  if (!/^\d+$/.test(text)) throw new Error(`TikTok ${field} is not a count: ${text}`);
  return Number(text);
}

const day = (record: ReportRecord) => record.dimensions.stat_time_day.slice(0, 10);

export function toCampaignReportRow(raw: unknown, rowCurrency: string): CampaignReportRow {
  const record = reportRecord.parse(raw);
  const m = record.metrics;
  const objective = attribute(m[CAMPAIGN_METRICS.objective]);
  const counts = {
    impressions: 0,
    clicks: 0,
    videoPlays: 0,
    videoWatched2s: 0,
    videoWatched6s: 0,
    videoViewsP25: 0,
    videoViewsP50: 0,
    videoViewsP75: 0,
    videoViewsP100: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    follows: 0,
  };
  for (const key of Object.keys(counts) as (keyof typeof counts)[]) {
    counts[key] = wholeCount(m[CAMPAIGN_METRICS[key]], CAMPAIGN_METRICS[key]);
  }
  return campaignReportRow.parse({
    date: day(record),
    campaignId: record.dimensions.campaign_id,
    campaignName: attribute(m[CAMPAIGN_METRICS.campaignName]) ?? "",
    ...(objective ? { objective } : {}),
    ...counts,
    spend: amount(m[CAMPAIGN_METRICS.spend], "spend"),
    currency: rowCurrency,
  });
}

/**
 * One row per conversion type a campaign-day has, with its count and value. A type with neither is
 * left out: no row is no conversions, as every ad platform's actions stream does.
 */
export function toCampaignActionsRows(raw: unknown, rowCurrency: string): CampaignActionsRow[] {
  const record = reportRecord.parse(raw);
  const rows: CampaignActionsRow[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_METRICS)) {
    const conversions = amount(record.metrics[fields.count], fields.count);
    const value = fields.value ? amount(record.metrics[fields.value], fields.value) : "0";
    if (Number(conversions) === 0 && Number(value) === 0) continue;
    rows.push(
      campaignActionsRow.parse({
        date: day(record),
        campaignId: record.dimensions.campaign_id,
        actionType,
        conversions,
        conversionsValue: value,
        currency: rowCurrency,
      }),
    );
  }
  return rows;
}
