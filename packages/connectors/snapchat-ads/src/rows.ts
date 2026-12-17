// Turns Snap stats records into stream rows. A record is one entity's day and the fields asked for.
// Money comes in micro-currency of the ad account's currency (`spend`, `*_value`), and becomes an
// exact decimal by moving the point. Counts must be whole; a field a day leaves out is 0, as Ads
// Manager shows it. Names come from the account's campaign, ad squad and ad lists, since stats
// carry only ids.

import { decimalString, microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";
import type { StatsRecord } from "./stats.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().min(1);

/**
 * The delivery fields every level reads, by the row field each fills. Ratios Snap also offers
 * (eCPM, eCPSU) are left out: Backcast derives them from the counts.
 *
 * - `clicks`: swipe ups (`swipes`), Snap's click: a swipe or tap through to the attachment.
 * - `videoViews`: Snap's video views, two seconds watched in a row or a swipe up.
 */
export const DELIVERY_FIELDS = {
  impressions: "impressions",
  clicks: "swipes",
  spend: "spend",
  videoViews: "video_views",
} as const;

export const DELIVERY_MEASURES = Object.keys(DELIVERY_FIELDS) as (keyof typeof DELIVERY_FIELDS)[];

/**
 * The conversions the actions streams read, each with its value, from the Snap Pixel and the
 * Conversions API, by Ads Manager's attribution windows. Each is its own event, so none overlaps
 * another.
 */
export const ACTION_FIELDS: Readonly<Record<string, { count: string; value: string }>> = {
  purchase: { count: "conversion_purchases", value: "conversion_purchases_value" },
  add_cart: { count: "conversion_add_cart", value: "conversion_add_cart_value" },
  sign_up: { count: "conversion_sign_ups", value: "conversion_sign_ups_value" },
};
export const ACTION_STATS = Object.values(ACTION_FIELDS).flatMap((a) => [a.count, a.value]);

const delivery = { impressions: count, clicks: count, spend: decimalString, videoViews: count };

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string().min(1),
  /** AWARENESS, WEB_CONVERSION, CATALOG_SALES and so on. */
  objective: z.string().optional(),
  ...delivery,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const adSquadReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adSquadId: id,
  adSquadName: z.string().min(1),
  ...delivery,
  currency,
});
export type AdSquadReportRow = z.infer<typeof adSquadReportRow>;

export const adReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adSquadId: id,
  adId: id,
  adName: z.string().min(1),
  ...delivery,
  currency,
});
export type AdReportRow = z.infer<typeof adReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

export const adActionsRow = campaignActionsRow.extend({ adSquadId: id, adId: id });
export type AdActionsRow = z.infer<typeof adActionsRow>;

/** The names stats don't carry, and each entity's parent, from the account's lists. */
export interface Names {
  campaigns: ReadonlyMap<string, { name: string; objective?: string }>;
  adSquads: ReadonlyMap<string, { name: string; campaignId: string }>;
  ads: ReadonlyMap<string, { name: string; adSquadId: string }>;
}

/** A JSON number's digits, never an exponent: one that needs one isn't an amount we can trust. */
function numberText(value: number, field: string): string {
  const text = String(value);
  if (!Number.isFinite(value) || /e/i.test(text)) {
    throw new Error(`Snapchat ${field} is out of range: ${text}`);
  }
  return text;
}

export function wholeCount(value: unknown, field: string): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  throw new Error(`Snapchat ${field} is not a count: ${String(value)}`);
}

/**
 * A micro-currency amount as an exact decimal string: `12345678` is `"12.345678"`. Snap sends
 * whole micros; a fraction of one is below a millionth of the currency, so it's rounded.
 */
export function microAmount(value: unknown, field: string): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : String(value).trim();
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`Snapchat ${field} is not an amount: ${text}`);
  const [, whole = "0", fraction] = match;
  if (fraction === undefined || /^0*$/.test(fraction)) return microsToDecimal(whole);
  const rounded = Math.round(Number(text));
  if (!Number.isSafeInteger(rounded)) throw new Error(`Snapchat ${field} is too large: ${text}`);
  return microsToDecimal(String(rounded));
}

/** A conversion count as an exact decimal string (Snap's are whole, but needn't be). */
export function decimalCount(value: unknown, field: string): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : String(value).trim();
  const parsed = decimalString.safeParse(text);
  if (!parsed.success || text.startsWith("-")) {
    throw new Error(`Snapchat ${field} is not a count: ${text}`);
  }
  return parsed.data;
}

function deliveryOf(stats: Record<string, unknown>) {
  return {
    impressions: wholeCount(stats.impressions, "impressions"),
    clicks: wholeCount(stats.swipes, "swipes"),
    spend: microAmount(stats.spend, "spend"),
    videoViews: wholeCount(stats.video_views, "video_views"),
  };
}

/** Each conversion a day has, with its count and value; one with neither is left out. */
function actionsOf(stats: Record<string, unknown>) {
  const out: { actionType: string; conversions: string; conversionsValue: string }[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_FIELDS)) {
    const conversions = decimalCount(stats[fields.count], fields.count);
    const conversionsValue = microAmount(stats[fields.value], fields.value);
    if (Number(conversions) === 0 && Number(conversionsValue) === 0) continue;
    out.push({ actionType, conversions, conversionsValue });
  }
  return out;
}

/** An ad squad's campaign, or null for one the lists don't place. */
export function squadParent(names: Names, adSquadId: string): string | null {
  return names.adSquads.get(adSquadId)?.campaignId ?? null;
}

/** An ad's squad and campaign, or null for one the lists don't place. */
export function adParents(
  names: Names,
  adId: string,
): { adSquadId: string; campaignId: string } | null {
  const adSquadId = names.ads.get(adId)?.adSquadId;
  const campaignId = adSquadId ? squadParent(names, adSquadId) : null;
  return adSquadId && campaignId ? { adSquadId, campaignId } : null;
}

export function toCampaignReportRow(
  record: StatsRecord,
  names: Names,
  rowCurrency: string,
): CampaignReportRow {
  const campaign = names.campaigns.get(record.id);
  return campaignReportRow.parse({
    date: record.date,
    campaignId: record.id,
    // A deleted campaign drops off the list: its id names it rather than nothing.
    campaignName: campaign?.name || `Snapchat campaign ${record.id}`,
    ...(campaign?.objective ? { objective: campaign.objective } : {}),
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

export function toCampaignActionsRows(
  record: StatsRecord,
  rowCurrency: string,
): CampaignActionsRow[] {
  return actionsOf(record.stats).map((a) =>
    campaignActionsRow.parse({
      date: record.date,
      campaignId: record.id,
      ...a,
      currency: rowCurrency,
    }),
  );
}

/** An ad squad's day, or null when the lists can't file it under a campaign (ADR 0035). */
export function toAdSquadReportRow(
  record: StatsRecord,
  names: Names,
  rowCurrency: string,
): AdSquadReportRow | null {
  const campaignId = squadParent(names, record.id);
  if (!campaignId) return null;
  return adSquadReportRow.parse({
    date: record.date,
    campaignId,
    adSquadId: record.id,
    adSquadName: names.adSquads.get(record.id)?.name || `Snapchat ad squad ${record.id}`,
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

/** An ad's day, or null when the lists can't file it under an ad squad and campaign. */
export function toAdReportRow(
  record: StatsRecord,
  names: Names,
  rowCurrency: string,
): AdReportRow | null {
  const parents = adParents(names, record.id);
  if (!parents) return null;
  return adReportRow.parse({
    date: record.date,
    ...parents,
    adId: record.id,
    adName: names.ads.get(record.id)?.name || `Snapchat ad ${record.id}`,
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

/** One row per conversion an ad's day has, or none when the ad can't be filed. */
export function toAdActionsRows(
  record: StatsRecord,
  names: Names,
  rowCurrency: string,
): AdActionsRow[] {
  const parents = adParents(names, record.id);
  if (!parents) return [];
  return actionsOf(record.stats).map((a) =>
    adActionsRow.parse({
      date: record.date,
      ...parents,
      adId: record.id,
      ...a,
      currency: rowCurrency,
    }),
  );
}
