// Detail below the campaign (ADR 0035): ad groups, ads with their format and landing page, and
// the conversions by ad. The report sends every number as a string, and "-" where a metric
// doesn't apply; ids are strings, since TikTok's run past what a JS number holds exactly.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import { ACTION_METRICS, amount, attribute, wholeCount } from "./rows.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().regex(/^\d+$/);

/** The delivery and video metrics every level reads, by the row field each fills. */
export const DELIVERY_METRICS = {
  impressions: "impressions",
  clicks: "clicks",
  spend: "spend",
  videoPlays: "video_play_actions",
  videoWatched2s: "video_watched_2s",
  videoWatched6s: "video_watched_6s",
  videoViewsP25: "video_views_p25",
  videoViewsP50: "video_views_p50",
  videoViewsP75: "video_views_p75",
  videoViewsP100: "video_views_p100",
} as const;

/** The measures the ad group and ad re-cuts carry: a subset of the campaign report's. */
export const DELIVERY_MEASURES = Object.keys(DELIVERY_METRICS) as (keyof typeof DELIVERY_METRICS)[];

const delivery = {
  impressions: count,
  clicks: count,
  spend: decimalString,
  /** Absent where TikTok sends "-": the metric doesn't apply. */
  videoPlays: count.optional(),
  videoWatched2s: count.optional(),
  videoWatched6s: count.optional(),
  videoViewsP25: count.optional(),
  videoViewsP50: count.optional(),
  videoViewsP75: count.optional(),
  videoViewsP100: count.optional(),
};

const metricValue = z.union([z.string(), z.number()]).nullable().optional();
const levelRecord = z.object({
  dimensions: z.object({
    adgroup_id: id.optional(),
    ad_id: id.optional(),
    stat_time_day: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  }),
  metrics: z.record(z.string(), metricValue).default({}),
});
type LevelRecord = z.infer<typeof levelRecord>;

function deliveryOf(m: LevelRecord["metrics"]) {
  const out: Record<string, number | string> = {};
  for (const [field, metric] of Object.entries(DELIVERY_METRICS)) {
    if (field === "spend") out[field] = amount(m[metric], metric);
    else if (field.startsWith("video") && attribute(m[metric]) === null) continue;
    else out[field] = wholeCount(m[metric], metric);
  }
  return out;
}

/** An id TikTok sends as an attribute metric, as text; it must be all digits. */
function idOf(m: LevelRecord["metrics"], field: string): string {
  const value = attribute(m[field]);
  if (value === null || !/^\d+$/.test(value)) throw new Error(`TikTok ${field} is not an id`);
  return value;
}

/**
 * Whether a record names the ids above its level. One TikTok can't resolve (a parent deleted for
 * good) can't be filed under its campaign; the stream leaves it out and logs it, so the re-cut
 * holds a little less than the totals rather than failing every run (ADR 0035).
 */
export function namesParents(raw: unknown, fields: readonly string[]): boolean {
  const parsed = levelRecord.safeParse(raw);
  if (!parsed.success) return true; // Let the row's own parse say what's wrong.
  return fields.every((f) => /^\d+$/.test(attribute(parsed.data.metrics[f]) ?? ""));
}

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string(),
  ...delivery,
  currency,
});
export type AdGroupReportRow = z.infer<typeof adGroupReportRow>;

/** Attribute metrics the ad group report reads besides its delivery. */
export const AD_GROUP_ATTRIBUTES = ["campaign_id", "adgroup_name"] as const;

export function toAdGroupReportRow(raw: unknown, rowCurrency: string): AdGroupReportRow {
  const record = levelRecord.parse(raw);
  const m = record.metrics;
  return adGroupReportRow.parse({
    date: record.dimensions.stat_time_day.slice(0, 10),
    campaignId: idOf(m, "campaign_id"),
    adGroupId: record.dimensions.adgroup_id,
    adGroupName: attribute(m.adgroup_name) ?? "",
    ...deliveryOf(m),
    currency: rowCurrency,
  });
}

export const adReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adId: id,
  adName: z.string().min(1),
  /** The ad's secondary_status (AD_STATUS_DELETE and so on), else its operation_status. */
  adStatus: z.string().optional(),
  /** ad_format: SINGLE_VIDEO, SINGLE_IMAGE, CAROUSEL_ADS and so on. */
  adType: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,60}$/)
    .optional(),
  /** landing_page_url without its query string or fragment, with a lowercase host. */
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  ...delivery,
  currency,
});
export type AdReportRow = z.infer<typeof adReportRow>;

/** Attribute metrics the ad report reads besides its delivery. */
export const AD_ATTRIBUTES = ["campaign_id", "adgroup_id", "ad_name"] as const;

/** What ad/get says about an ad. */
export interface AdInfo {
  status?: string;
  adType?: string;
  finalUrl?: string;
}

export function toAdReportRow(
  raw: unknown,
  rowCurrency: string,
  ads: ReadonlyMap<string, AdInfo>,
): AdReportRow {
  const record = levelRecord.parse(raw);
  const m = record.metrics;
  const adId = record.dimensions.ad_id ?? "";
  const ad = ads.get(adId);
  return adReportRow.parse({
    date: record.dimensions.stat_time_day.slice(0, 10),
    campaignId: idOf(m, "campaign_id"),
    adGroupId: idOf(m, "adgroup_id"),
    adId,
    adName: attribute(m.ad_name) ?? `Ad ${adId}`,
    ...(ad?.status ? { adStatus: ad.status } : {}),
    ...(ad?.adType ? { adType: ad.adType } : {}),
    ...(ad?.finalUrl ? { finalUrl: ad.finalUrl } : {}),
    ...deliveryOf(m),
    currency: rowCurrency,
  });
}

/**
 * A landing page as the warehouse keeps it: scheme, lowercase host and path, without the query
 * string or fragment, which carry tracking parameters and can carry personal data.
 */
export function landingPage(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  const page = `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}`;
  return page.length <= 2000 ? page : undefined;
}

/** The fields ad/get reads for each ad that delivered. */
export const AD_INFO_FIELDS = [
  "ad_id",
  "ad_format",
  "landing_page_url",
  "landing_page_urls",
  "operation_status",
  "secondary_status",
] as const;

export const adInfoRecord = z.object({
  ad_id: z.union([id, z.number().refine(Number.isSafeInteger).transform(String)]),
  ad_format: z.string().nullable().optional(),
  landing_page_url: z.string().nullable().optional(),
  /** Several pages, for ads that rotate them: the first stands for the ad. */
  landing_page_urls: z.array(z.unknown()).nullable().optional(),
  operation_status: z.string().nullable().optional(),
  secondary_status: z.string().nullable().optional(),
});

export function toAdInfo(raw: unknown): [string, AdInfo] {
  const ad = adInfoRecord.parse(raw);
  const format = attribute(ad.ad_format);
  const status = attribute(ad.secondary_status) ?? attribute(ad.operation_status);
  const finalUrl =
    landingPage(ad.landing_page_url) ??
    landingPage(ad.landing_page_urls?.find((u) => typeof u === "string"));
  return [
    ad.ad_id,
    {
      ...(status ? { status } : {}),
      ...(format && /^[A-Z][A-Z0-9_]{0,60}$/.test(format) ? { adType: format } : {}),
      ...(finalUrl ? { finalUrl } : {}),
    },
  ];
}

export const adActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type AdActionsRow = z.infer<typeof adActionsRow>;

/** One row per conversion type an ad's day has, as the campaign actions are. */
export function toAdActionsRows(raw: unknown, rowCurrency: string): AdActionsRow[] {
  const record = levelRecord.parse(raw);
  const m = record.metrics;
  const rows: AdActionsRow[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_METRICS)) {
    const conversions = amount(m[fields.count], fields.count);
    const value = fields.value ? amount(m[fields.value], fields.value) : "0";
    if (Number(conversions) === 0 && Number(value) === 0) continue;
    rows.push(
      adActionsRow.parse({
        date: record.dimensions.stat_time_day.slice(0, 10),
        campaignId: idOf(m, "campaign_id"),
        adGroupId: idOf(m, "adgroup_id"),
        adId: record.dimensions.ad_id,
        actionType,
        conversions,
        conversionsValue: value,
        currency: rowCurrency,
      }),
    );
  }
  return rows;
}
