// Turns Google Ads result rows into stream rows. int64 fields arrive as JSON strings, doubles as
// JSON numbers, and a field at its default is left out, so every reader has a default.

import { z } from "zod";
import { decimalString } from "@backcast/connectors-sdk";
import { readField } from "./gaql.ts";

export const currency = z.string().regex(/^[A-Z]{3}$/);
export const count = z.int().nonnegative();

const micros = z.string().regex(/^\d+$/);
/** A share Google reports as a fraction of impressions, 0 to 1. */
export const rate = decimalString.refine(
  (v) => Number(v) >= 0 && Number(v) <= 1,
  "a rate from 0 to 1",
);

/** What every level reports. */
export const core = {
  impressions: count,
  clicks: count,
  /** metrics.cost_micros as a whole-number string; the warehouse moves the point exactly. */
  costMicros: micros,
  /** Primary conversion actions only, fractional (data-driven attribution splits them). */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** Primary and secondary actions: the Google Ads UI's "All conv.". */
  allConversions: decimalString,
  allConversionsValue: decimalString,
};

/**
 * TrueView views and the quartile rates (shares of impressions). Google answers 0 for these on
 * campaign types that can't serve video; the warehouse keeps them only where `channelType` can.
 */
const video = {
  videoViews: count,
  videoP25Rate: rate,
  videoP50Rate: rate,
  videoP75Rate: rate,
  videoP100Rate: rate,
};

export const campaignRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  campaignStatus: z.string().optional(),
  channelType: z.string().optional(),
  ...core,
  viewThroughConversions: count,
  /**
   * metrics.revenue_micros: revenue from conversions with cart data. Signed: it comes from
   * conversions, which retractions can take below zero on a day.
   */
  cartRevenueMicros: z.string().regex(/^-?\d+$/),
  engagements: count,
  ...video,
  currency,
});
export type CampaignRow = z.infer<typeof campaignRow>;

/** The measures a re-cut of the campaign rows may carry: the core ones and the video ones. */
export const CORE_MEASURES = [
  "impressions",
  "clicks",
  "costMicros",
  "conversions",
  "conversionsValue",
  "allConversions",
  "allConversionsValue",
] as const;
export const VIDEO_MEASURES = [
  "videoViews",
  "videoP25Rate",
  "videoP50Rate",
  "videoP75Rate",
  "videoP100Rate",
] as const;

/**
 * Ad groups and Performance Max asset groups per day. An asset group's `adGroupType` is
 * `ASSET_GROUP`, and it has no video counts.
 */
export const adGroupRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  adGroupId: z.string().min(1),
  adGroupName: z.string(),
  adGroupStatus: z.string().optional(),
  adGroupType: z.string().regex(/^[A-Z][A-Z0-9_]{0,60}$/),
  ...core,
  ...z.object(video).partial().shape,
  currency,
});
export type AdGroupRow = z.infer<typeof adGroupRow>;

export const adRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  adGroupId: z.string().min(1),
  adId: z.string().min(1),
  /** The ad's own name, else its first headline, else its type and id: never blank. */
  adName: z.string().min(1),
  adStatus: z.string().optional(),
  /** Google's AdType: RESPONSIVE_SEARCH_AD, VIDEO_RESPONSIVE_AD and so on. */
  adType: z.string().regex(/^[A-Z][A-Z0-9_]{0,60}$/),
  /** The first final URL without its query string or fragment, with a lowercase host. */
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  ...core,
  ...video,
  currency,
});
export type AdRow = z.infer<typeof adRow>;

/** Google's segments.device names, with UNKNOWN and UNSPECIFIED folded into OTHER. */
export const DEVICES = ["MOBILE", "DESKTOP", "TABLET", "CONNECTED_TV", "OTHER"] as const;

export const deviceRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  channelType: z.string().optional(),
  device: z.enum(DEVICES),
  ...core,
  videoViews: count,
  currency,
});
export type DeviceRow = z.infer<typeof deviceRow>;

export const conversionActionRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** The action's resource name, customers/<id>/conversionActions/<id>. */
  conversionActionId: z.string().min(1),
  conversionActionName: z.string(),
  conversionActionCategory: z.string().regex(/^[A-Z][A-Z_]{0,60}$/),
  /** metrics.all_conversions and its value: primary and secondary actions. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /**
   * metrics.conversions and its value for this action: zero for a secondary action, so these sum
   * to the campaign's own conversions. Landed in raw now so the warehouse can replay them once
   * it has a column for them.
   */
  primaryConversions: decimalString,
  primaryConversionsValue: decimalString,
  currency,
});
export type ConversionActionRow = z.infer<typeof conversionActionRow>;

export function text(row: unknown, field: string): string {
  const value = readField(row, field);
  if (value === undefined || value === null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  throw new Error(`Google Ads field ${field} is not a scalar`);
}

/** An int64 count: a whole-number string, or absent for zero. */
export function countOf(row: unknown, field: string): number {
  const value = text(row, field) || "0";
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Google Ads field ${field} is not a count: ${value}`);
  }
  return Number(value);
}

/** An int64 micros amount, kept as its digits so it never passes through a float. */
export function microsOf(row: unknown, field: string): string {
  const value = text(row, field) || "0";
  if (!/^\d+$/.test(value)) throw new Error(`Google Ads field ${field} is not micros: ${value}`);
  return value.replace(/^0+(?=\d)/, "");
}

/**
 * A double (conversions, conversion value) as a decimal string. Google computes these as doubles,
 * so the JSON number is already the exact value; this writes its shortest form without an
 * exponent, and never rounds through arithmetic.
 */
export function doubleOf(row: unknown, field: string): string {
  const value = readField(row, field);
  if (value === undefined || value === null) return "0";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`Google Ads field ${field} is not a number`);
  return toDecimal(n);
}

/**
 * A rate Google reports as a share of impressions, held to 0 to 1. One just past a bound (a
 * rounding slip in Google's estimate) is held to it rather than failing the whole campaign read.
 */
export function rateOf(row: unknown, field: string): string {
  const value = doubleOf(row, field);
  if (value.startsWith("-")) return "0";
  return Number(value) > 1 ? "1" : value;
}

/** An int64 micros amount that may be negative, as cart data revenue can be on a day. */
export function signedMicrosOf(row: unknown, field: string): string {
  const value = text(row, field) || "0";
  if (!/^-?\d+$/.test(value)) throw new Error(`Google Ads field ${field} is not micros: ${value}`);
  return value.replace(/^(-?)0+(?=\d)/, "$1");
}

export function toDecimal(n: number): string {
  const shortest = String(n);
  if (!/e/i.test(shortest)) return shortest;
  // Only tiny or huge values print with an exponent. A huge double is a whole number; for a tiny
  // one, twelve places is beyond the warehouse's six.
  if (Math.abs(n) >= 1e21) return BigInt(n).toString();
  const fixed = n.toFixed(12).replace(/\.?0+$/, "");
  return fixed === "-0" ? "0" : fixed;
}

export function coreOf(result: unknown) {
  return {
    impressions: countOf(result, "metrics.impressions"),
    clicks: countOf(result, "metrics.clicks"),
    costMicros: microsOf(result, "metrics.cost_micros"),
    conversions: doubleOf(result, "metrics.conversions"),
    conversionsValue: doubleOf(result, "metrics.conversions_value"),
    allConversions: doubleOf(result, "metrics.all_conversions"),
    allConversionsValue: doubleOf(result, "metrics.all_conversions_value"),
  };
}

function videoOf(result: unknown) {
  return {
    videoViews: countOf(result, "metrics.video_trueview_views"),
    videoP25Rate: rateOf(result, "metrics.video_quartile_p25_rate"),
    videoP50Rate: rateOf(result, "metrics.video_quartile_p50_rate"),
    videoP75Rate: rateOf(result, "metrics.video_quartile_p75_rate"),
    videoP100Rate: rateOf(result, "metrics.video_quartile_p100_rate"),
  };
}

/** The fields every row carries about where it is: day, campaign and the campaign's type. */
function placeOf(result: unknown) {
  const channel = text(result, "campaign.advertising_channel_type");
  return {
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    ...(channel ? { channelType: channel } : {}),
  };
}

/** An optional enum or text field, left out when Google left it out. */
function optional<K extends string>(key: K, value: string): { [P in K]?: string } {
  return (value ? { [key]: value } : {}) as { [P in K]?: string };
}

export function toCampaignRow(result: unknown): CampaignRow {
  return campaignRow.parse({
    ...placeOf(result),
    campaignName: text(result, "campaign.name"),
    ...optional("campaignStatus", text(result, "campaign.status")),
    ...coreOf(result),
    viewThroughConversions: countOf(result, "metrics.view_through_conversions"),
    cartRevenueMicros: signedMicrosOf(result, "metrics.revenue_micros"),
    engagements: countOf(result, "metrics.engagements"),
    ...videoOf(result),
    currency: text(result, "customer.currency_code"),
  });
}

export function toAdGroupRow(result: unknown): AdGroupRow {
  return adGroupRow.parse({
    ...placeOf(result),
    adGroupId: text(result, "ad_group.id"),
    adGroupName: text(result, "ad_group.name"),
    ...optional("adGroupStatus", text(result, "ad_group.status")),
    adGroupType: text(result, "ad_group.type") || "UNSPECIFIED",
    ...coreOf(result),
    ...videoOf(result),
    currency: text(result, "customer.currency_code"),
  });
}

export function toAssetGroupRow(result: unknown): AdGroupRow {
  return adGroupRow.parse({
    ...placeOf(result),
    adGroupId: text(result, "asset_group.id"),
    adGroupName: text(result, "asset_group.name"),
    ...optional("adGroupStatus", text(result, "asset_group.status")),
    adGroupType: "ASSET_GROUP",
    ...coreOf(result),
    currency: text(result, "customer.currency_code"),
  });
}

/** "RESPONSIVE_SEARCH_AD" as words: "Responsive search ad". */
export function typeWords(type: string): string {
  const words = type.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The first non-empty `text` of a list of ad text assets, such as a responsive ad's headlines. */
function firstText(result: unknown, field: string): string {
  const assets = readField(result, field);
  if (!Array.isArray(assets)) return "";
  for (const asset of assets) {
    const value = (asset as { text?: unknown } | null)?.text;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/**
 * A landing page as the warehouse keeps it: scheme, lowercase host and path, without the query
 * string or fragment, which carry tracking parameters and can carry personal data. Undefined for
 * anything that isn't an http(s) URL or is too long to keep.
 */
export function landingPage(url: string): string | undefined {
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

export function toAdRow(result: unknown): AdRow {
  const adId = text(result, "ad_group_ad.ad.id");
  const adType = text(result, "ad_group_ad.ad.type") || "UNSPECIFIED";
  const urls = readField(result, "ad_group_ad.ad.final_urls");
  const first =
    Array.isArray(urls) && typeof urls[0] === "string" ? landingPage(urls[0]) : undefined;
  return adRow.parse({
    ...placeOf(result),
    adGroupId: text(result, "ad_group.id"),
    adId,
    // Most search ads have no name of their own: their first headline is what people recognize.
    adName:
      text(result, "ad_group_ad.ad.name").trim() ||
      firstText(result, "ad_group_ad.ad.responsive_search_ad.headlines") ||
      firstText(result, "ad_group_ad.ad.responsive_display_ad.headlines") ||
      `${typeWords(adType)} ${adId}`,
    ...optional("adStatus", text(result, "ad_group_ad.status")),
    adType,
    ...(first ? { finalUrl: first } : {}),
    ...coreOf(result),
    ...videoOf(result),
    currency: text(result, "customer.currency_code"),
  });
}

/**
 * Two exact decimal strings added, through bigints, never a float. Either may be negative: Google's
 * conversions go below zero on a day that retractions outweigh.
 */
export function addDecimal(a: string, b: string): string {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const units = (v: string) => {
    const negative = v.startsWith("-");
    const [whole = "0", frac = ""] = (negative ? v.slice(1) : v).split(".");
    const n = BigInt(whole + frac.padEnd(scale, "0"));
    return negative ? -n : n;
  };
  const sum = units(a) + units(b);
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, "0");
  const whole = scale === 0 ? digits : digits.slice(0, -scale);
  const frac = scale === 0 ? "" : digits.slice(-scale).replace(/0+$/, "");
  const value = frac ? `${whole}.${frac}` : whole;
  return sum < 0n ? `-${value}` : value;
}

/**
 * Campaign rows per day and device. Google's UNKNOWN and UNSPECIFIED devices are kept as OTHER,
 * summed with it, so each campaign's day has one row per device and its spend is all there.
 */
export function toDeviceRows(results: readonly unknown[]): DeviceRow[] {
  const rows = new Map<string, DeviceRow>();
  for (const result of results) {
    const raw = text(result, "segments.device");
    const device = (DEVICES as readonly string[]).includes(raw) ? raw : "OTHER";
    const row = deviceRow.parse({
      ...placeOf(result),
      device,
      ...coreOf(result),
      videoViews: countOf(result, "metrics.video_trueview_views"),
      currency: text(result, "customer.currency_code"),
    });
    const key = JSON.stringify([row.date, row.campaignId, row.device]);
    const seen = rows.get(key);
    rows.set(
      key,
      seen === undefined
        ? row
        : {
            ...seen,
            impressions: seen.impressions + row.impressions,
            clicks: seen.clicks + row.clicks,
            costMicros: (BigInt(seen.costMicros) + BigInt(row.costMicros)).toString(),
            conversions: addDecimal(seen.conversions, row.conversions),
            conversionsValue: addDecimal(seen.conversionsValue, row.conversionsValue),
            allConversions: addDecimal(seen.allConversions, row.allConversions),
            allConversionsValue: addDecimal(seen.allConversionsValue, row.allConversionsValue),
            videoViews: seen.videoViews + row.videoViews,
          },
    );
  }
  // A merged row is checked again, so a bad sum fails here rather than in the warehouse load.
  return [...rows.values()].map((row) => deviceRow.parse(row));
}

export function toConversionActionRow(result: unknown): ConversionActionRow {
  return conversionActionRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    conversionActionId: text(result, "segments.conversion_action"),
    conversionActionName: text(result, "segments.conversion_action_name"),
    // Google's own ConversionActionCategory name, kept verbatim: what counts as a lead is decided
    // when reading, and a flattened category couldn't be recovered later.
    conversionActionCategory: text(result, "segments.conversion_action_category") || "DEFAULT",
    conversions: doubleOf(result, "metrics.all_conversions"),
    conversionsValue: doubleOf(result, "metrics.all_conversions_value"),
    primaryConversions: doubleOf(result, "metrics.conversions"),
    primaryConversionsValue: doubleOf(result, "metrics.conversions_value"),
    currency: text(result, "customer.currency_code"),
  });
}
