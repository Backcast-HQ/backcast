// Turns Sponsored Products report records into stream rows. Amazon writes counts as JSON numbers,
// and ids and amounts are read as text (client.ts's parseExact), so nothing rounds through a float.
//
// Attribution: Amazon credits a sale to an ad when the shopper bought within 1, 7, 14 or 30 days of
// a click. Backcast reads 7 days for Sponsored Products: the window Amazon's own console shows
// sellers for these ads, and the shorter one, which claims less of what the shopper would have
// bought anyway. The 14-day counts (what Amazon shows vendors, and the window of Sponsored Brands
// and Display) are landed in raw on the campaign rows, so a change of mind can replay them.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().regex(/^\d{1,30}$/);

/** The text form of a JSON value Amazon may send as a number or a string. */
const idIn = z.union([id, z.number().int().nonnegative().transform(String)]).pipe(id);
const countIn = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .nullish()
  .transform((v) => v ?? 0)
  .pipe(count);
const amountIn = z
  .union([decimalString, z.number().transform(String)])
  .nullish()
  .transform((v) => v ?? "0")
  .pipe(decimalString);
const textIn = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

/** Fields read as text before parsing: ids past 2^53 and amounts never go through a float. */
export const EXACT_FIELDS = [
  "campaignId",
  "adGroupId",
  "keywordId",
  "profileId",
  "cost",
  "sales7d",
  "sales14d",
] as const;

/** What every report level reads: delivery, and 7-day attributed purchases and sales. */
const DELIVERY = ["impressions", "clicks", "cost", "purchases7d", "sales7d"] as const;

/**
 * The columns each report asks for. Ratios Amazon also offers (costPerClick, clickThroughRate,
 * acosClicks7d, roasClicks7d) are left out: they're wrong once two days or campaigns add up, and
 * Backcast derives them from the counts.
 */
export const CAMPAIGN_COLUMNS = [
  "date",
  "campaignId",
  "campaignName",
  "campaignStatus",
  ...DELIVERY,
  "purchases14d",
  "sales14d",
  "unitsSoldClicks7d",
] as const;
export const AD_GROUP_COLUMNS = [
  "date",
  "campaignId",
  "adGroupId",
  "adGroupName",
  "adStatus",
  ...DELIVERY,
] as const;
export const KEYWORD_COLUMNS = [
  "date",
  "campaignId",
  "adGroupId",
  "keywordId",
  "keyword",
  "matchType",
  "adKeywordStatus",
  ...DELIVERY,
] as const;
export const SEARCH_TERM_COLUMNS = [
  "date",
  "campaignId",
  "adGroupId",
  "searchTerm",
  "matchType",
  "keywordType",
  ...DELIVERY,
] as const;

/** Keywords only: product and automatic targets aren't keywords, and have no keyword text. */
export const KEYWORD_TYPES = ["BROAD", "PHRASE", "EXACT"] as const;

const delivery = {
  impressions: count,
  clicks: count,
  /** cost: spend in the profile's currency. */
  spend: decimalString,
  /** purchases7d and sales7d: orders and their sales within 7 days of a click. */
  purchases7d: count,
  sales7d: decimalString,
};

const deliveryIn = z.object({
  date: z.iso.date(),
  campaignId: idIn,
  impressions: countIn,
  clicks: countIn,
  cost: amountIn,
  purchases7d: countIn,
  sales7d: amountIn,
});

function deliveryOf(r: z.infer<typeof deliveryIn>) {
  return {
    date: r.date,
    campaignId: r.campaignId,
    impressions: r.impressions,
    clicks: r.clicks,
    spend: r.cost,
    purchases7d: r.purchases7d,
    sales7d: r.sales7d,
  };
}

/** A status as Amazon names it (ENABLED, PAUSED, ARCHIVED), or nothing. */
const status = textIn.transform((v) => {
  const s = v.trim().toUpperCase();
  return /^[A-Z][A-Z_]{0,40}$/.test(s) ? s : undefined;
});

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  /** Empty when Amazon sends none. */
  campaignName: z.string(),
  campaignStatus: z.string().optional(),
  ...delivery,
  /** 14-day purchases and sales, kept for replay; the warehouse reads the 7-day pair. */
  purchases14d: count,
  sales14d: decimalString,
  /** Units in the 7-day purchases. No warehouse column holds units yet. */
  unitsSold7d: count,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export function toCampaignReportRow(record: unknown, currencyCode: string): CampaignReportRow {
  const r = deliveryIn
    .extend({
      campaignName: textIn,
      campaignStatus: status,
      purchases14d: countIn,
      sales14d: amountIn,
      unitsSoldClicks7d: countIn,
    })
    .parse(record);
  return campaignReportRow.parse({
    ...deliveryOf(r),
    campaignName: r.campaignName,
    ...(r.campaignStatus ? { campaignStatus: r.campaignStatus } : {}),
    purchases14d: r.purchases14d,
    sales14d: r.sales14d,
    unitsSold7d: r.unitsSoldClicks7d,
    currency: currencyCode,
  });
}

/** The one action Amazon reports: purchases within 7 days of a click, with their sales. */
export const PURCHASES_7D = "purchases_7d";

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

/** The campaign's purchases as an action row; none on a day with neither purchases nor sales. */
export function toCampaignActionsRows(record: unknown, currencyCode: string): CampaignActionsRow[] {
  const r = deliveryIn.parse(record);
  if (r.purchases7d === 0 && Number(r.sales7d) === 0) return [];
  return [
    campaignActionsRow.parse({
      date: r.date,
      campaignId: r.campaignId,
      actionType: PURCHASES_7D,
      conversions: String(r.purchases7d),
      conversionsValue: r.sales7d,
      currency: currencyCode,
    }),
  ];
}

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string(),
  adGroupStatus: z.string().optional(),
  ...delivery,
  currency,
});
export type AdGroupReportRow = z.infer<typeof adGroupReportRow>;

export function toAdGroupReportRow(record: unknown, currencyCode: string): AdGroupReportRow {
  const r = deliveryIn
    .extend({ adGroupId: idIn, adGroupName: textIn, adStatus: status })
    .parse(record);
  return adGroupReportRow.parse({
    ...deliveryOf(r),
    adGroupId: r.adGroupId,
    adGroupName: r.adGroupName,
    ...(r.adStatus ? { adGroupStatus: r.adStatus } : {}),
    currency: currencyCode,
  });
}

/** A match type as a code: BROAD, PHRASE, EXACT, or a target's TARGETING_EXPRESSION. */
function matchTypeOf(...candidates: string[]): string {
  for (const c of candidates) {
    const code = c
      .trim()
      .toUpperCase()
      .replace(/[^A-Z_]/g, "_");
    if (/^[A-Z][A-Z_]{0,30}$/.test(code)) return code;
  }
  return "UNKNOWN";
}

export const keywordRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  keywordId: id,
  keywordText: z.string().min(1).max(500),
  /** BROAD, PHRASE or EXACT. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  keywordStatus: z.string().optional(),
  ...delivery,
  currency,
});
export type KeywordRow = z.infer<typeof keywordRow>;

/** A keyword's row, or null for a record that names no keyword (a target that slipped through). */
export function toKeywordRow(record: unknown, currencyCode: string): KeywordRow | null {
  const r = deliveryIn
    .extend({
      adGroupId: idIn,
      keywordId: idIn,
      keyword: textIn,
      matchType: textIn,
      adKeywordStatus: status,
    })
    .parse(record);
  const text = r.keyword.trim();
  if (!text || text.length > 500) return null;
  return keywordRow.parse({
    ...deliveryOf(r),
    adGroupId: r.adGroupId,
    keywordId: r.keywordId,
    keywordText: text,
    matchType: matchTypeOf(r.matchType),
    ...(r.adKeywordStatus ? { keywordStatus: r.adKeywordStatus } : {}),
    currency: currencyCode,
  });
}

/** The longest search term kept, as Google's; a longer one is left out. */
export const MAX_TERM_LENGTH = 1000;
/** The most UTF-8 bytes a term may take, so its raw row key stays under the 2,000 allowed. */
export const MAX_TERM_BYTES = 1500;

export const searchTermRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  /** What the shopper typed, as Amazon reports it (lowercase). An ASIN for a product target. */
  searchTerm: z.string().min(1).max(MAX_TERM_LENGTH),
  /** The match type of what matched it: BROAD, PHRASE, EXACT, or a target's type. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  ...delivery,
  currency,
});
export type SearchTermRow = z.infer<typeof searchTermRow>;

const encoder = new TextEncoder();

/**
 * Search term rows, one per day, ad group, term and match type. Amazon reports a term once for
 * each keyword or target it matched, so terms that matched two keywords of one match type in an
 * ad group are summed into one row. A term too long to keep is left out, and counted.
 */
export function toSearchTermRows(
  records: readonly unknown[],
  currencyCode: string,
): { rows: SearchTermRow[]; dropped: number } {
  const recordIn = deliveryIn.extend({
    adGroupId: idIn,
    searchTerm: textIn,
    matchType: textIn,
    keywordType: textIn,
  });
  const byKey = new Map<string, SearchTermRow>();
  let dropped = 0;
  for (const record of records) {
    const r = recordIn.parse(record);
    const term = r.searchTerm.trim();
    if (!term || term.length > MAX_TERM_LENGTH || encoder.encode(term).length > MAX_TERM_BYTES) {
      dropped += 1;
      continue;
    }
    const row = {
      ...deliveryOf(r),
      adGroupId: r.adGroupId,
      searchTerm: term,
      matchType: matchTypeOf(r.matchType, r.keywordType),
      currency: currencyCode,
    };
    const key = JSON.stringify([row.date, row.campaignId, row.adGroupId, term, row.matchType]);
    const seen = byKey.get(key);
    byKey.set(
      key,
      searchTermRow.parse(
        seen
          ? {
              ...seen,
              impressions: seen.impressions + row.impressions,
              clicks: seen.clicks + row.clicks,
              spend: addDecimal(seen.spend, row.spend),
              purchases7d: seen.purchases7d + row.purchases7d,
              sales7d: addDecimal(seen.sales7d, row.sales7d),
            }
          : row,
      ),
    );
  }
  return { rows: [...byKey.values()], dropped };
}

/** Adds two non-negative decimal strings exactly. */
export function addDecimal(a: string, b: string): string {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const units = (v: string) => {
    const [whole = "0", fraction = ""] = v.split(".");
    return BigInt(whole + fraction.padEnd(scale, "0"));
  };
  const sum = (units(a) + units(b)).toString().padStart(scale + 1, "0");
  if (scale === 0) return sum;
  const whole = sum.slice(0, -scale);
  const fraction = sum.slice(-scale).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
