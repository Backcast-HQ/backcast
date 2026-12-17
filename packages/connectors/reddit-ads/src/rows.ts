// Turns Reddit report rows into stream rows. A record is one entity's day and the fields asked
// for. Spend comes in micro-currency of the ad account's currency, and conversion values in its
// cents (Reddit's own scaling, per field); both become exact decimals by moving the point. Counts
// must be whole; a field a day leaves out is 0, as Ads Manager shows it. Names come from the
// account's campaign, ad group and ad lists, since reports carry only ids.

import { decimalString, microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";
import type { StatsRecord } from "./stats.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().min(1);

/** The delivery fields every level reads. Ratios Reddit also offers are derived, never read. */
export const DELIVERY_FIELDS = ["impressions", "clicks", "spend"] as const;
export const DELIVERY_MEASURES = ["impressions", "clicks", "spend"] as const;

/**
 * The conversions the actions streams read. Reddit splits each event's count by click-through and
 * view-through and gives one value for both; each action is Ads Manager's total of the two, with
 * that value. Each is its own Reddit Pixel or Conversions API event, so none overlaps another.
 */
export const ACTION_FIELDS: Readonly<
  Record<string, { clicks: string; views: string; value: string }>
> = {
  purchase: {
    clicks: "conversion_purchase_clicks",
    views: "conversion_purchase_views",
    value: "conversion_purchase_total_value",
  },
  add_to_cart: {
    clicks: "conversion_add_to_cart_clicks",
    views: "conversion_add_to_cart_views",
    value: "conversion_add_to_cart_total_value",
  },
  sign_up: {
    clicks: "conversion_sign_up_clicks",
    views: "conversion_sign_up_views",
    value: "conversion_sign_up_total_value",
  },
};
export const ACTION_STATS = Object.values(ACTION_FIELDS).flatMap((a) => [
  a.clicks,
  a.views,
  a.value,
]);

const delivery = { impressions: count, clicks: count, spend: decimalString };

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string().min(1),
  /** CONVERSIONS, TRAFFIC, IMPRESSIONS and so on. */
  objective: z.string().optional(),
  ...delivery,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string().min(1),
  ...delivery,
  currency,
});
export type AdGroupReportRow = z.infer<typeof adGroupReportRow>;

export const adReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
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

export const adActionsRow = campaignActionsRow.extend({ adGroupId: id, adId: id });
export type AdActionsRow = z.infer<typeof adActionsRow>;

/** The names reports don't carry, and each entity's parent, from the account's lists. */
export interface Names {
  campaigns: ReadonlyMap<string, { name: string; objective?: string }>;
  adGroups: ReadonlyMap<string, { name: string; campaignId: string }>;
  ads: ReadonlyMap<string, { name: string; adGroupId: string }>;
}

/** A JSON number's digits, never an exponent: one that needs one isn't an amount we can trust. */
function numberText(value: number, field: string): string {
  const text = String(value);
  if (!Number.isFinite(value) || /e/i.test(text)) {
    throw new Error(`Reddit ${field} is out of range: ${text}`);
  }
  return text;
}

export function wholeCount(value: unknown, field: string): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  throw new Error(`Reddit ${field} is not a count: ${String(value)}`);
}

/** A whole number of 10^-places units as a decimal string, without trailing zeros. No regex. */
function unitsToDecimal(units: bigint, places: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  let fraction = digits.slice(digits.length - places);
  let end = fraction.length;
  while (end > 0 && fraction[end - 1] === "0") end -= 1;
  fraction = fraction.slice(0, end);
  const out = fraction ? `${whole}.${fraction}` : whole;
  return negative && out !== "0" ? `-${out}` : out;
}

/** A whole amount in units of 10^-places of the currency, as an exact decimal string. */
function scaled(value: unknown, field: string, places: 2 | 6): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : String(value).trim();
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`Reddit ${field} is not an amount: ${text}`);
  const [, whole = "0", fraction] = match;
  let units = whole;
  if (fraction !== undefined && !/^0*$/.test(fraction)) {
    // A fraction of the smallest unit is rounded away.
    const rounded = Math.round(Number(text));
    if (!Number.isSafeInteger(rounded)) throw new Error(`Reddit ${field} is too large: ${text}`);
    units = String(rounded);
  }
  if (places === 6) return microsToDecimal(units);
  return unitsToDecimal(BigInt(units), 2);
}

/** Micro-currency (spend) as an exact decimal: `12345678` is `"12.345678"`. */
export function microAmount(value: unknown, field: string): string {
  return scaled(value, field, 6);
}

/** Cents (conversion values) as an exact decimal: `12345` is `"123.45"`. */
export function centAmount(value: unknown, field: string): string {
  return scaled(value, field, 2);
}

/** A conversion count as an exact decimal string (Reddit's are whole, but needn't be). */
export function decimalCount(value: unknown, field: string): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : String(value).trim();
  const parsed = decimalString.safeParse(text);
  if (!parsed.success || text.startsWith("-")) {
    throw new Error(`Reddit ${field} is not a count: ${text}`);
  }
  return parsed.data;
}

/** Two decimal strings added exactly, by aligning their points. */
function addDecimals(a: string, b: string): string {
  const places = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const units = (s: string) => {
    const [w = "0", f = ""] = s.split(".");
    return BigInt(w + f.padEnd(places, "0"));
  };
  return unitsToDecimal(units(a) + units(b), places);
}

function deliveryOf(stats: Record<string, unknown>) {
  return {
    impressions: wholeCount(stats.impressions, "impressions"),
    clicks: wholeCount(stats.clicks, "clicks"),
    spend: microAmount(stats.spend, "spend"),
  };
}

/** Each conversion a day has, with its count and value; one with neither is left out. */
function actionsOf(stats: Record<string, unknown>) {
  const out: { actionType: string; conversions: string; conversionsValue: string }[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_FIELDS)) {
    const conversions = addDecimals(
      decimalCount(stats[fields.clicks], fields.clicks),
      decimalCount(stats[fields.views], fields.views),
    );
    const conversionsValue = centAmount(stats[fields.value], fields.value);
    if (Number(conversions) === 0 && Number(conversionsValue) === 0) continue;
    out.push({ actionType, conversions, conversionsValue });
  }
  return out;
}

/** An ad group's campaign, or null for one the lists don't place. */
export function groupParent(names: Names, adGroupId: string): string | null {
  return names.adGroups.get(adGroupId)?.campaignId ?? null;
}

/** An ad's group and campaign, or null for one the lists don't place. */
export function adParents(
  names: Names,
  adId: string,
): { adGroupId: string; campaignId: string } | null {
  const adGroupId = names.ads.get(adId)?.adGroupId;
  const campaignId = adGroupId ? groupParent(names, adGroupId) : null;
  return adGroupId && campaignId ? { adGroupId, campaignId } : null;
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
    // A campaign the list no longer has: its id names it rather than nothing.
    campaignName: campaign?.name || `Reddit campaign ${record.id}`,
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

/** An ad group's day, or null when the lists can't file it under a campaign (ADR 0035). */
export function toAdGroupReportRow(
  record: StatsRecord,
  names: Names,
  rowCurrency: string,
): AdGroupReportRow | null {
  const campaignId = groupParent(names, record.id);
  if (!campaignId) return null;
  return adGroupReportRow.parse({
    date: record.date,
    campaignId,
    adGroupId: record.id,
    adGroupName: names.adGroups.get(record.id)?.name || `Reddit ad group ${record.id}`,
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

/** An ad's day, or null when the lists can't file it under an ad group and campaign. */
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
    adName: names.ads.get(record.id)?.name || `Reddit ad ${record.id}`,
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
