// Detail below the campaign (ADR 0035): ad sets, ads and their creatives, devices, and the actions
// by ad and by device, plus the video counts every level carries. Insights sends every number as
// a string; counts must be whole, and spend and values stay exact decimal strings.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  type CampaignActionsRow,
  campaignInsightsRow,
  toCampaignActionsRows,
  toCampaignInsightsRow,
} from "./rows.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

const actionStat = z.object({ action_type: z.string().min(1), value: z.string() });
const stats = z.array(actionStat).optional();

/** The Insights fields for the video counts, requested with every level's delivery. */
export const VIDEO_FIELDS = [
  "actions",
  "video_continuous_2_sec_watched_actions",
  "video_thruplay_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p100_watched_actions",
] as const;

const detailInsight = z.object({
  date_start: z.string(),
  date_stop: z.string().optional(),
  campaign_id: z.string().min(1),
  adset_id: z.string().optional(),
  adset_name: z.string().optional(),
  ad_id: z.string().optional(),
  ad_name: z.string().optional(),
  impression_device: z.string().optional(),
  impressions: z.string().optional(),
  clicks: z.string().optional(),
  spend: z.string().optional(),
  account_currency: z.string(),
  actions: stats,
  video_continuous_2_sec_watched_actions: stats,
  video_thruplay_watched_actions: stats,
  video_p25_watched_actions: stats,
  video_p50_watched_actions: stats,
  video_p75_watched_actions: stats,
  video_p100_watched_actions: stats,
});
type DetailInsight = z.infer<typeof detailInsight>;

function parse(record: unknown): DetailInsight {
  const row = detailInsight.parse(record);
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) {
    throw new Error(`Meta insight spans ${row.date_start}..${row.date_stop}, not one day`);
  }
  return row;
}

function whole(value: string | undefined, field: string): number {
  const text = value ?? "0";
  if (!/^\d+$/.test(text)) throw new Error(`Meta ${field} is not a count: ${text}`);
  return Number(text);
}

/** The `video_view` entry of a video stat (each carries one), as a whole count; absent is 0. */
function videoCount(list: DetailInsight["actions"], field: string): number {
  const entry = (list ?? []).find((s) => s.action_type === "video_view");
  return whole(entry?.value, field);
}

const VIDEO_STATS = [
  "video_continuous_2_sec_watched_actions",
  "video_thruplay_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p100_watched_actions",
] as const;

/**
 * Whether a row served video. Meta leaves the video fields out, and sends no `video_view` action,
 * for an ad with none; its counts are then not reported (null), never 0, which would drag down
 * every video rate (ADR 0035).
 */
function servedVideo(row: DetailInsight): boolean {
  return (
    VIDEO_STATS.some((f) => row[f] !== undefined) ||
    (row.actions ?? []).some((s) => s.action_type === "video_view")
  );
}

/** Delivery and video counts, as every level reports them. */
export const delivery = {
  impressions: count,
  /** clicks (all clicks), as Insights reports them. */
  clicks: count,
  spend: decimalString,
  /** The `video_view` action: 3-second plays, Ads Manager's "3-second video plays". */
  videoViews: count.optional(),
  videoViews2s: count.optional(),
  videoThruplays: count.optional(),
  videoP25: count.optional(),
  videoP50: count.optional(),
  videoP75: count.optional(),
  videoP100: count.optional(),
};

/** The measures `campaign_insights_daily` and its re-cuts carry. */
export const DELIVERY_MEASURES = [
  "impressions",
  "clicks",
  "spend",
  "videoViews",
  "videoViews2s",
  "videoThruplays",
  "videoP25",
  "videoP50",
  "videoP75",
  "videoP100",
] as const;

export function deliveryOf(row: DetailInsight) {
  return {
    impressions: whole(row.impressions, "impressions"),
    clicks: whole(row.clicks, "clicks"),
    spend: row.spend ?? "0",
    ...(servedVideo(row)
      ? {
          videoViews: videoCount(row.actions, "video_view"),
          videoViews2s: videoCount(row.video_continuous_2_sec_watched_actions, "2-second plays"),
          videoThruplays: videoCount(row.video_thruplay_watched_actions, "ThruPlays"),
          videoP25: videoCount(row.video_p25_watched_actions, "25% plays"),
          videoP50: videoCount(row.video_p50_watched_actions, "50% plays"),
          videoP75: videoCount(row.video_p75_watched_actions, "75% plays"),
          videoP100: videoCount(row.video_p100_watched_actions, "100% plays"),
        }
      : {}),
  };
}

/** Campaign insights with their video counts (ADR 0035). */
export const campaignRow = campaignInsightsRow.extend({
  videoViews: count.optional(),
  videoViews2s: count.optional(),
  videoThruplays: count.optional(),
  videoP25: count.optional(),
  videoP50: count.optional(),
  videoP75: count.optional(),
  videoP100: count.optional(),
});
export type CampaignRow = z.infer<typeof campaignRow>;

export function toCampaignRow(record: unknown): CampaignRow {
  const { impressions: _i, clicks: _c, spend: _s, ...video } = deliveryOf(parse(record));
  return campaignRow.parse({ ...toCampaignInsightsRow(record), ...video });
}

export const adSetRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSetId: z.string().min(1),
  adSetName: z.string().min(1),
  ...delivery,
  currency,
});
export type AdSetRow = z.infer<typeof adSetRow>;

export function toAdSetRow(record: unknown): AdSetRow {
  const row = parse(record);
  return adSetRow.parse({
    date: row.date_start,
    campaignId: row.campaign_id,
    adSetId: row.adset_id,
    adSetName: row.adset_name?.trim() || `Ad set ${row.adset_id ?? ""}`,
    ...deliveryOf(row),
    currency: row.account_currency,
  });
}

/**
 * Meta's creative has no single type, so its format is read off the creative as Ads Manager shows
 * it (ADR 0035).
 */
export const AD_FORMATS = ["CAROUSEL", "COLLECTION", "DYNAMIC", "VIDEO", "IMAGE", "OTHER"] as const;

export const adRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSetId: z.string().min(1),
  adId: z.string().min(1),
  adName: z.string().min(1),
  /** The ad's effective_status, when its creative was read. */
  adStatus: z.string().optional(),
  adType: z.enum(AD_FORMATS).optional(),
  /** The creative's link without its query string or fragment, with a lowercase host. */
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  ...delivery,
  currency,
});
export type AdRow = z.infer<typeof adRow>;

/** What an ad's creative says about it, from the `ads` edge. */
export interface Creative {
  status?: string;
  adType: (typeof AD_FORMATS)[number];
  finalUrl?: string;
}

export function toAdRow(record: unknown, creatives: ReadonlyMap<string, Creative>): AdRow {
  const row = parse(record);
  const adId = row.ad_id ?? "";
  const creative = creatives.get(adId);
  return adRow.parse({
    date: row.date_start,
    campaignId: row.campaign_id,
    adSetId: row.adset_id,
    adId,
    adName: row.ad_name?.trim() || `Ad ${adId}`,
    ...(creative?.status ? { adStatus: creative.status } : {}),
    ...(creative ? { adType: creative.adType } : {}),
    ...(creative?.finalUrl ? { finalUrl: creative.finalUrl } : {}),
    ...deliveryOf(row),
    currency: row.account_currency,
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

const creativeSpec = z
  .object({
    object_type: z.string().optional(),
    object_url: z.string().optional(),
    video_id: z.string().optional(),
    object_story_spec: z
      .object({
        link_data: z
          .object({
            link: z.string().optional(),
            child_attachments: z.array(z.unknown()).optional(),
            collection_thumbnails: z.array(z.unknown()).optional(),
          })
          .optional(),
        video_data: z
          .object({
            call_to_action: z
              .object({ value: z.object({ link: z.string().optional() }).optional() })
              .optional(),
          })
          .optional(),
        photo_data: z.unknown().optional(),
        template_data: z.object({ link: z.string().optional() }).optional(),
      })
      .optional(),
    asset_feed_spec: z
      .object({
        ad_formats: z.array(z.string()).optional(),
        link_urls: z.array(z.object({ website_url: z.string().optional() })).optional(),
      })
      .optional(),
  })
  .optional();

export const adNode = z.object({
  id: z.string().min(1),
  effective_status: z.string().optional(),
  creative: creativeSpec,
});

/** The `ads` edge fields read for each ad that delivered. */
export const AD_NODE_FIELDS =
  "id,effective_status,creative{object_type,object_url,video_id,object_story_spec,asset_feed_spec}";

/** An asset feed's single format, in this connector's words; several, or automatic, is dynamic. */
const FEED_FORMATS: Readonly<Record<string, Creative["adType"]>> = {
  SINGLE_IMAGE: "IMAGE",
  SINGLE_VIDEO: "VIDEO",
  CAROUSEL: "CAROUSEL",
};

/**
 * An ad's format and landing page from its creative: a carousel has child attachments, a
 * collection collection thumbnails; an asset feed is the one format it names, else dynamic, as is
 * a catalog template; a video ad has a video; then an image (a promoted post's SHARE included).
 * Its link is the link data's, else the video's call to action, else the asset feed's first
 * website URL, else the template's, as Signal reads it, else the creative's object URL. A creative
 * in a shape this doesn't know gives nothing, rather than failing the read.
 */
export function toCreative(node: unknown): Creative | undefined {
  const parsed = adNode.safeParse(node);
  if (!parsed.success) return undefined;
  const ad = parsed.data;
  const c = ad.creative;
  const story = c?.object_story_spec;
  const link = story?.link_data;
  const adType: Creative["adType"] = link?.child_attachments?.length
    ? "CAROUSEL"
    : link?.collection_thumbnails?.length
      ? "COLLECTION"
      : c?.asset_feed_spec || story?.template_data
        ? ((c?.asset_feed_spec?.ad_formats?.length === 1
            ? FEED_FORMATS[c.asset_feed_spec.ad_formats[0] ?? ""]
            : undefined) ?? "DYNAMIC")
        : story?.video_data || c?.video_id || c?.object_type === "VIDEO"
          ? "VIDEO"
          : link || story?.photo_data || c?.object_type === "PHOTO" || c?.object_type === "SHARE"
            ? "IMAGE"
            : "OTHER";
  const finalUrl = landingPage(
    link?.link ??
      story?.video_data?.call_to_action?.value?.link ??
      c?.asset_feed_spec?.link_urls?.find((u) => u.website_url)?.website_url ??
      story?.template_data?.link ??
      c?.object_url,
  );
  return {
    ...(ad.effective_status ? { status: ad.effective_status } : {}),
    adType,
    ...(finalUrl ? { finalUrl } : {}),
  };
}

/**
 * Meta's impression_device in Google's segments.device names: phones are MOBILE, tablets TABLET,
 * desktop DESKTOP, anything else OTHER.
 */
export function deviceOf(impressionDevice: string | undefined): string {
  switch (impressionDevice?.toLowerCase()) {
    case "iphone":
    case "android_smartphone":
    case "ipod":
      return "MOBILE";
    case "ipad":
    case "android_tablet":
      return "TABLET";
    case "desktop":
      return "DESKTOP";
    default:
      return "OTHER";
  }
}

export const DEVICES = ["MOBILE", "DESKTOP", "TABLET", "CONNECTED_TV", "OTHER"] as const;

export const deviceRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  device: z.enum(DEVICES),
  impressions: count,
  clicks: count,
  spend: decimalString,
  videoViews: count.optional(),
  currency,
});
export type DeviceRow = z.infer<typeof deviceRow>;

/**
 * Two exact decimal strings added, through bigints, never a float. Either may be negative: an
 * action count can go below zero on a day retractions outweigh.
 */
export function addDecimal(a: string, b: string): string {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const units = (v: string) => {
    const negative = v.startsWith("-");
    const [w = "0", frac = ""] = (negative ? v.slice(1) : v).split(".");
    const n = BigInt(w + frac.padEnd(scale, "0"));
    return negative ? -n : n;
  };
  const sum = units(a) + units(b);
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, "0");
  const intPart = scale === 0 ? digits : digits.slice(0, -scale);
  const frac = scale === 0 ? "" : digits.slice(-scale).replace(/0+$/, "");
  const value = frac ? `${intPart}.${frac}` : intPart;
  return sum < 0n ? `-${value}` : value;
}

/**
 * Campaign rows per day and device. Several of Meta's devices are one device here (an iPhone and
 * an Android phone are both MOBILE), so their rows are summed, exactly.
 */
export function toDeviceRows(records: readonly unknown[]): DeviceRow[] {
  const rows = new Map<string, DeviceRow>();
  for (const record of records) {
    const row = parse(record);
    const d = deliveryOf(row);
    const next = {
      date: row.date_start,
      campaignId: row.campaign_id,
      device: deviceOf(row.impression_device),
      impressions: d.impressions,
      clicks: d.clicks,
      spend: d.spend,
      ...(d.videoViews === undefined ? {} : { videoViews: d.videoViews }),
      currency: row.account_currency,
    };
    const key = JSON.stringify([next.date, next.campaignId, next.device]);
    const seen = rows.get(key);
    rows.set(
      key,
      deviceRow.parse(
        seen === undefined
          ? next
          : {
              ...seen,
              impressions: seen.impressions + next.impressions,
              clicks: seen.clicks + next.clicks,
              spend: addDecimal(seen.spend, next.spend),
              ...(seen.videoViews === undefined && next.videoViews === undefined
                ? {}
                : { videoViews: (seen.videoViews ?? 0) + (next.videoViews ?? 0) }),
            },
      ),
    );
  }
  return [...rows.values()];
}

export const adActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adSetId: z.string().min(1),
  adId: z.string().min(1),
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type AdActionsRow = z.infer<typeof adActionsRow>;

/** Each ad's actions per day, typed and kept as the campaign actions are. */
export function toAdActionsRows(record: unknown): AdActionsRow[] {
  const row = parse(record);
  return toCampaignActionsRows(record).map((a) =>
    adActionsRow.parse({ ...a, adSetId: row.adset_id, adId: row.ad_id }),
  );
}

export const deviceActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  device: z.enum(DEVICES),
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type DeviceActionsRow = z.infer<typeof deviceActionsRow>;

/** Each campaign's actions per day and device, Meta's devices summed into this one's, exactly. */
export function toDeviceActionsRows(records: readonly unknown[]): DeviceActionsRow[] {
  const rows = new Map<string, DeviceActionsRow>();
  for (const record of records) {
    const device = deviceOf(parse(record).impression_device);
    for (const a of toCampaignActionsRows(record) as CampaignActionsRow[]) {
      const key = JSON.stringify([a.date, a.campaignId, device, a.actionType]);
      const seen = rows.get(key);
      rows.set(
        key,
        deviceActionsRow.parse(
          seen === undefined
            ? { ...a, device }
            : {
                ...seen,
                conversions: addDecimal(seen.conversions, a.conversions),
                conversionsValue: addDecimal(seen.conversionsValue, a.conversionsValue),
              },
        ),
      );
    }
  }
  return [...rows.values()];
}
