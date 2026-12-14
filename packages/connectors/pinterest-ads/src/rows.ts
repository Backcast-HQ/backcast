// Turns Pinterest report records into stream rows. A record is one entity's day: `DATE` and the
// columns asked for, by their names. Money comes in micro-units of the ad account's currency
// (`*_IN_MICRO_DOLLAR`, whatever the currency), and becomes an exact decimal by moving the point.
// Counts must be whole; a column a record leaves out is 0, as Ads Manager shows it.

import { decimalString, microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().regex(/^\d+$/);

/**
 * The delivery columns every level reads, by the row field each fills. Paid only (`_1`): earned
 * impressions, clicks and saves (`_2`) are people re-sharing a promoted Pin, which the spend didn't
 * buy. Ratios Pinterest also offers (CTR, CPC, ROAS, CPA) are left out: Backcast derives them from
 * the counts.
 *
 * - `clicks`: pin clicks (`CLICKTHROUGH_1`), clicks anywhere on the Pin, Ads Manager's "Pin clicks".
 * - `outboundClicks`: clicks through to the advertiser's site (`OUTBOUND_CLICK_1`).
 * - `saves`: Pins saved to a board (`REPIN_1`).
 * - `engagements`: Pinterest's own total of saves, Pin clicks, outbound clicks and carousel swipes.
 */
export const DELIVERY_COLUMNS = {
  impressions: "IMPRESSION_1",
  clicks: "CLICKTHROUGH_1",
  spend: "SPEND_IN_MICRO_DOLLAR",
  outboundClicks: "OUTBOUND_CLICK_1",
  saves: "REPIN_1",
  engagements: "ENGAGEMENT_1",
} as const;

/** The measures every level carries: the ad group and ad re-cuts' are the campaign's. */
export const DELIVERY_MEASURES = Object.keys(DELIVERY_COLUMNS) as (keyof typeof DELIVERY_COLUMNS)[];

/**
 * The conversion counts the actions streams read, each with its value, from the Pinterest tag (and
 * the Conversions API) across clicks, engagements and views, by Ads Manager's attribution windows.
 * Each is its own event type, so none overlaps another.
 */
export const ACTION_COLUMNS: Readonly<Record<string, { count: string; value: string }>> = {
  checkout: { count: "TOTAL_CHECKOUT", value: "TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR" },
  add_to_cart: { count: "TOTAL_ADD_TO_CART", value: "TOTAL_ADD_TO_CART_VALUE_IN_MICRO_DOLLAR" },
  signup: { count: "TOTAL_SIGNUP", value: "TOTAL_SIGNUP_VALUE_IN_MICRO_DOLLAR" },
  lead: { count: "TOTAL_LEAD", value: "TOTAL_LEAD_VALUE_IN_MICRO_DOLLAR" },
};
export const ACTION_FIELDS = Object.values(ACTION_COLUMNS).flatMap((a) => [a.count, a.value]);

/** The entity columns each level's report reads, besides the measures. */
export const ATTRIBUTES = {
  campaign: ["CAMPAIGN_ID", "CAMPAIGN_NAME", "CAMPAIGN_OBJECTIVE_TYPE"],
  adGroup: ["CAMPAIGN_ID", "AD_GROUP_ID", "AD_GROUP_NAME"],
  ad: ["CAMPAIGN_ID", "AD_GROUP_ID", "AD_ID", "AD_NAME"],
} as const;

const delivery = {
  impressions: count,
  clicks: count,
  spend: decimalString,
  outboundClicks: count,
  saves: count,
  engagements: count,
};

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string(),
  /** AWARENESS, CONSIDERATION, WEB_CONVERSION, CATALOG_SALES and so on. */
  objective: z.string().optional(),
  ...delivery,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string(),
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

export const reportRecord = z
  .object({ DATE: z.string().regex(/^\d{4}-\d{2}-\d{2}/) })
  .catchall(z.unknown());
export type ReportRecord = z.infer<typeof reportRecord>;

/** An attribute's text, or null for blanks. */
export function attribute(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

/**
 * An id as text. Pinterest's run to 18 digits, past what a JS number holds exactly, so a number is
 * taken only while it's still exact; one that isn't has lost digits in JSON.parse already.
 */
export function idOf(value: unknown, field: string): string {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Pinterest ${field} has lost digits: read it as text`);
    }
    return String(value);
  }
  const text = attribute(value);
  if (text === null || !/^\d+$/.test(text)) throw new Error(`Pinterest ${field} is not an id`);
  return text;
}

export function wholeCount(value: unknown, field: string): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Pinterest ${field} is not a count: ${value}`);
    }
    return value;
  }
  const text = attribute(value) ?? "0";
  if (!/^\d+$/.test(text)) throw new Error(`Pinterest ${field} is not a count: ${text}`);
  return Number(text);
}

/**
 * A micro-unit amount as an exact decimal string: `12345678` is `"12.345678"`. Pinterest sends
 * whole micros; a fraction of one (an average it computed) is below a millionth of the currency,
 * so it's rounded to the nearest micro.
 */
export function microAmount(value: unknown, field: string): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : (attribute(value) ?? "0");
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`Pinterest ${field} is not an amount: ${text}`);
  const [, whole = "0", fraction] = match;
  if (fraction === undefined || /^0*$/.test(fraction)) return microsToDecimal(whole);
  const rounded = Math.round(Number(text));
  if (!Number.isSafeInteger(rounded)) throw new Error(`Pinterest ${field} is too large: ${text}`);
  return microsToDecimal(String(rounded));
}

/** A conversion count as an exact decimal string (Pinterest's are whole, but needn't be). */
export function decimalCount(value: unknown, field: string): string {
  if (value === null || value === undefined) return "0";
  const text = typeof value === "number" ? numberText(value, field) : (attribute(value) ?? "0");
  const parsed = decimalString.safeParse(text);
  if (!parsed.success || text.startsWith("-")) {
    throw new Error(`Pinterest ${field} is not a count: ${text}`);
  }
  return parsed.data;
}

/** A JSON number's digits, never an exponent: one that needs one isn't an amount we can trust. */
function numberText(value: number, field: string): string {
  const text = String(value);
  if (!Number.isFinite(value) || /e/i.test(text)) {
    throw new Error(`Pinterest ${field} is out of range: ${text}`);
  }
  return text;
}

const day = (record: ReportRecord) => record.DATE.slice(0, 10);

function deliveryOf(record: ReportRecord) {
  const out: Record<string, number | string> = {};
  for (const [field, column] of Object.entries(DELIVERY_COLUMNS)) {
    out[field] =
      field === "spend" ? microAmount(record[column], column) : wholeCount(record[column], column);
  }
  return out;
}

/**
 * Whether a record names the ids above its level. One Pinterest can't resolve can't be filed under
 * its campaign; the stream leaves it out and logs it, so the re-cut holds a little less than the
 * totals rather than failing every run (ADR 0035).
 */
export function namesParents(raw: unknown, fields: readonly string[]): boolean {
  const parsed = reportRecord.safeParse(raw);
  if (!parsed.success) return true; // Let the row's own parse say what's wrong.
  return fields.every((f) => {
    try {
      idOf(parsed.data[f], f);
      return true;
    } catch {
      return false;
    }
  });
}

export function toCampaignReportRow(raw: unknown, rowCurrency: string): CampaignReportRow {
  const record = reportRecord.parse(raw);
  const objective = attribute(record.CAMPAIGN_OBJECTIVE_TYPE);
  return campaignReportRow.parse({
    date: day(record),
    campaignId: idOf(record.CAMPAIGN_ID, "CAMPAIGN_ID"),
    campaignName: attribute(record.CAMPAIGN_NAME) ?? "",
    ...(objective ? { objective } : {}),
    ...deliveryOf(record),
    currency: rowCurrency,
  });
}

export function toAdGroupReportRow(raw: unknown, rowCurrency: string): AdGroupReportRow {
  const record = reportRecord.parse(raw);
  return adGroupReportRow.parse({
    date: day(record),
    campaignId: idOf(record.CAMPAIGN_ID, "CAMPAIGN_ID"),
    adGroupId: idOf(record.AD_GROUP_ID, "AD_GROUP_ID"),
    adGroupName: attribute(record.AD_GROUP_NAME) ?? "",
    ...deliveryOf(record),
    currency: rowCurrency,
  });
}

export function toAdReportRow(raw: unknown, rowCurrency: string): AdReportRow {
  const record = reportRecord.parse(raw);
  const adId = idOf(record.AD_ID, "AD_ID");
  return adReportRow.parse({
    date: day(record),
    campaignId: idOf(record.CAMPAIGN_ID, "CAMPAIGN_ID"),
    adGroupId: idOf(record.AD_GROUP_ID, "AD_GROUP_ID"),
    adId,
    // An ad made without a name has none in the report: its id names it.
    adName: attribute(record.AD_NAME) ?? `Pinterest ad ${adId}`,
    ...deliveryOf(record),
    currency: rowCurrency,
  });
}

/** Each conversion type a record has, with its count and value; one with neither is left out. */
function actionsOf(record: ReportRecord) {
  const out: { actionType: string; conversions: string; conversionsValue: string }[] = [];
  for (const [actionType, columns] of Object.entries(ACTION_COLUMNS)) {
    const conversions = decimalCount(record[columns.count], columns.count);
    const conversionsValue = microAmount(record[columns.value], columns.value);
    if (Number(conversions) === 0 && Number(conversionsValue) === 0) continue;
    out.push({ actionType, conversions, conversionsValue });
  }
  return out;
}

/**
 * One row per conversion type a campaign-day has. No row is no conversions, as every ad
 * platform's actions stream does.
 */
export function toCampaignActionsRows(raw: unknown, rowCurrency: string): CampaignActionsRow[] {
  const record = reportRecord.parse(raw);
  return actionsOf(record).map((a) =>
    campaignActionsRow.parse({
      date: day(record),
      campaignId: idOf(record.CAMPAIGN_ID, "CAMPAIGN_ID"),
      ...a,
      currency: rowCurrency,
    }),
  );
}

/** One row per conversion type an ad's day has, as the campaign actions are. */
export function toAdActionsRows(raw: unknown, rowCurrency: string): AdActionsRow[] {
  const record = reportRecord.parse(raw);
  return actionsOf(record).map((a) =>
    adActionsRow.parse({
      date: day(record),
      campaignId: idOf(record.CAMPAIGN_ID, "CAMPAIGN_ID"),
      adGroupId: idOf(record.AD_GROUP_ID, "AD_GROUP_ID"),
      adId: idOf(record.AD_ID, "AD_ID"),
      ...a,
      currency: rowCurrency,
    }),
  );
}
