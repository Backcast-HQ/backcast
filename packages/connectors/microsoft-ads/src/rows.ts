// Turns Microsoft Advertising report rows (CSV records, every value a string) into stream rows.
// Amounts stay exact decimal strings; counts are whole numbers. Names follow Google Ads' rows, so
// the warehouse maps both platforms the same way (ADR 0035).

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";

export const currency = z.string().regex(/^[A-Z]{3}$/);
export const count = z.int().nonnegative();
export const code = z.string().regex(/^[A-Z][A-Z0-9_]{0,60}$/);

/** Microsoft's empty cell, and its "--" for a value it doesn't report. */
const BLANK = new Set(["", "--"]);

/**
 * A report decimal as an exact decimal string. Format version 2.0 drops the thousands separator
 * from revenue but not, by its own list, from spend, so commas are dropped everywhere; a percent
 * sign too, though no column read here has one. Blank is 0.
 */
export function decimalCell(value: string | undefined): string {
  const text = (value ?? "").trim().replace(/[,%]/g, "");
  if (BLANK.has(text)) return "0";
  const parsed = decimalString.safeParse(text.startsWith(".") ? `0${text}` : text);
  if (!parsed.success) throw new Error(`not a decimal: "${text.slice(0, 40)}"`);
  return normalizeDecimal(parsed.data);
}

/** A report count as a whole number. Blank is 0. */
export function countCell(value: string | undefined): number {
  const text = (value ?? "").trim().replace(/,/g, "");
  if (BLANK.has(text)) return 0;
  if (!/^\d+$/.test(text)) throw new Error(`not a count: "${text.slice(0, 40)}"`);
  return Number(text);
}

/** Drops zeros before the first digit that counts, keeping a minus sign: "-007" is "-7". */
function dropLeadingZeros(value: string): string {
  const sign = value.startsWith("-") ? "-" : "";
  let i = sign.length;
  while (i < value.length - 1 && value[i] === "0" && value[i + 1] !== ".") i++;
  return sign + value.slice(i);
}

/**
 * Drops trailing zeros and a bare point, so "12.50" and "12.5" are one value. Loops, not regexes,
 * so a long run of zeros can't make it slow.
 */
function normalizeDecimal(value: string): string {
  if (!value.includes(".")) return dropLeadingZeros(value);
  let end = value.length;
  while (end > 0 && value[end - 1] === "0") end--;
  if (value[end - 1] === ".") end--;
  const trimmed = dropLeadingZeros(value.slice(0, end));
  return trimmed === "-0" ? "0" : trimmed;
}

function units(value: string, scale: number): bigint {
  const negative = value.startsWith("-");
  const [whole = "0", frac = ""] = (negative ? value.slice(1) : value).split(".");
  const n = BigInt(whole + frac.padEnd(scale, "0"));
  return negative ? -n : n;
}

const scaleOf = (...values: string[]) =>
  Math.max(0, ...values.map((v) => v.split(".")[1]?.length ?? 0));

/** a + b, exactly. */
export function addDecimal(a: string, b: string): string {
  const scale = scaleOf(a, b);
  const sum = units(a, scale) + units(b, scale);
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, "0");
  const whole = scale === 0 ? digits : digits.slice(0, -scale);
  const frac = scale === 0 ? "" : digits.slice(-scale).replace(/0+$/, "");
  const value = frac ? `${whole}.${frac}` : whole;
  return sum < 0n ? `-${value}` : value;
}

/** Negative, zero or positive as a is less than, equal to or more than b. */
export function compareDecimal(a: string, b: string): number {
  const scale = scaleOf(a, b);
  const x = units(a, scale);
  const y = units(b, scale);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * A Microsoft word as a code: "Search & content" becomes SEARCH_AND_CONTENT, "Performance max"
 * PERFORMANCE_MAX, "DynamicSearchAds" DYNAMIC_SEARCH_ADS. Empty for nothing usable.
 */
export function toCode(value: string | undefined): string {
  const words = (value ?? "")
    .trim()
    .replace(/&/g, " and ")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
    .slice(0, 61);
  return /^[A-Z]/.test(words) ? words.replace(/_+$/, "") : "";
}

/** What every level reports: delivery, spend, and conversions with their revenue. */
export const core = {
  impressions: count,
  clicks: count,
  /** Spend in the account's currency. */
  spend: decimalString,
  /**
   * ConversionsQualified and Revenue: goals counted in conversions (not excluded from bidding),
   * fractional where attribution splits them.
   */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** AllConversionsQualified and AllRevenue: every goal. */
  allConversions: decimalString,
  allConversionsValue: decimalString,
};
export type Core = z.infer<z.ZodObject<typeof core>>;

/** The measures a re-cut of the campaign rows may carry. */
export const CORE_MEASURES = [
  "impressions",
  "clicks",
  "spend",
  "conversions",
  "conversionsValue",
  "allConversions",
  "allConversionsValue",
] as const;

/** The report columns behind `core`, in the order they're asked for. */
export const CORE_COLUMNS = [
  "Impressions",
  "Clicks",
  "Spend",
  "ConversionsQualified",
  "Revenue",
  "AllConversionsQualified",
  "AllRevenue",
] as const;

export function coreOf(r: Record<string, string>): Core {
  return {
    impressions: countCell(r.Impressions),
    clicks: countCell(r.Clicks),
    spend: decimalCell(r.Spend),
    conversions: decimalCell(r.ConversionsQualified),
    conversionsValue: decimalCell(r.Revenue),
    allConversions: decimalCell(r.AllConversionsQualified),
    allConversionsValue: decimalCell(r.AllRevenue),
  };
}

function addCore(a: Core, b: Core): Core {
  return {
    impressions: a.impressions + b.impressions,
    clicks: a.clicks + b.clicks,
    spend: addDecimal(a.spend, b.spend),
    conversions: addDecimal(a.conversions, b.conversions),
    conversionsValue: addDecimal(a.conversionsValue, b.conversionsValue),
    allConversions: addDecimal(a.allConversions, b.allConversions),
    allConversionsValue: addDecimal(a.allConversionsValue, b.allConversionsValue),
  };
}

/**
 * Rows summed by key: Microsoft can split one day of one entity over several report rows (a
 * search term matched through two keywords), so each key is one row, the first row's names kept.
 */
export function sumByKey<R extends Core & { date: string }>(
  rows: readonly R[],
  key: (r: R) => readonly string[],
  extra: (a: R, b: R) => Partial<R> = () => ({}),
): R[] {
  const out = new Map<string, R>();
  for (const row of rows) {
    const k = JSON.stringify([row.date, ...key(row)]);
    const seen = out.get(k);
    out.set(k, seen ? { ...seen, ...addCore(seen, row), ...extra(seen, row) } : row);
  }
  return [...out.values()];
}

const date = z.iso.date();
const id = z.string().regex(/^\d{1,20}$/);

export const campaignRow = z.object({
  date,
  campaignId: id,
  /** Never blank: a deleted campaign's empty name becomes "Microsoft Ads campaign <id>". */
  campaignName: z.string().min(1),
  /** Active, Paused, Deleted and so on, as Microsoft words it. */
  campaignStatus: z.string().optional(),
  /** CampaignType as a code: SEARCH_AND_CONTENT, SHOPPING, PERFORMANCE_MAX, AUDIENCE and so on. */
  campaignType: code.optional(),
  ...core,
  /** ViewThroughConversionsQualified: fractional, so it stays in raw (the wh column is whole). */
  viewThroughConversions: decimalString,
  currency,
});
export type CampaignRow = z.infer<typeof campaignRow>;

export const CAMPAIGN_COLUMNS = [
  "TimePeriod",
  "CampaignId",
  "CampaignName",
  "CampaignStatus",
  "CampaignType",
  "CurrencyCode",
  ...CORE_COLUMNS,
  "ViewThroughConversionsQualified",
] as const;

const nameOr = (name: string | undefined, fallback: string) => {
  const trimmed = (name ?? "").trim();
  return trimmed === "" ? fallback : trimmed;
};
const optional = <K extends string>(key: K, value: string | undefined) =>
  value === undefined || value.trim() === "" ? {} : ({ [key]: value.trim() } as Record<K, string>);

export function toCampaignRow(r: Record<string, string>): CampaignRow {
  const type = toCode(r.CampaignType);
  return campaignRow.parse({
    date: r.TimePeriod,
    campaignId: r.CampaignId,
    campaignName: nameOr(r.CampaignName, `Microsoft Ads campaign ${r.CampaignId ?? ""}`),
    ...optional("campaignStatus", r.CampaignStatus),
    ...(type ? { campaignType: type } : {}),
    ...coreOf(r),
    viewThroughConversions: decimalCell(r.ViewThroughConversionsQualified),
    currency: r.CurrencyCode,
  });
}

/**
 * Microsoft's ConversionGoalCategory as the category names Backcast classifies conversion actions
 * by (Google's ConversionActionCategory, ADR 0016). Other, None, Unknown and any new one are
 * DEFAULT: stored and choosable, never assumed to be purchases.
 */
const CATEGORIES: Readonly<Record<string, string>> = {
  Purchase: "PURCHASE",
  AddToCart: "ADD_TO_CART",
  BeginCheckout: "BEGIN_CHECKOUT",
  BookAppointment: "BOOK_APPOINTMENT",
  Contact: "CONTACT",
  Download: "DOWNLOAD",
  GetDirections: "GET_DIRECTIONS",
  OutboundClick: "OUTBOUND_CLICK",
  PageView: "PAGE_VIEW",
  RequestQuote: "REQUEST_QUOTE",
  Signup: "SIGNUP",
  SubmitLeadForm: "SUBMIT_LEAD_FORM",
  Subscribe: "SUBSCRIBE_PAID",
};

export function goalCategory(category: string | null | undefined): string {
  return category && Object.hasOwn(CATEGORIES, category)
    ? (CATEGORIES[category] ?? "DEFAULT")
    : "DEFAULT";
}

export const goalRow = z.object({
  date,
  campaignId: id,
  goalId: id,
  /** Never blank: a goal with no name is "Microsoft Ads goal <id>". */
  goalName: z.string().min(1),
  /** GoalType: Url, Event, Duration, PagesViewedPerVisit, AppInstall, OfflineConversion... */
  goalType: z.string().optional(),
  /** The goal's category, as Backcast names categories: PURCHASE, SUBMIT_LEAD_FORM, DEFAULT... */
  goalCategory: code,
  /** AllConversionsQualified and AllRevenue: every goal, as Google's action rows count. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** ConversionsQualified and Revenue: zero for a goal excluded from bidding. */
  primaryConversions: decimalString,
  primaryConversionsValue: decimalString,
  currency,
});
export type GoalRow = z.infer<typeof goalRow>;

export const GOAL_COLUMNS = [
  "TimePeriod",
  "CampaignId",
  "GoalId",
  "Goal",
  "GoalType",
  "ConversionsQualified",
  "Revenue",
  "AllConversionsQualified",
  "AllRevenue",
] as const;

export function toGoalRow(
  r: Record<string, string>,
  categories: ReadonlyMap<string, string>,
  accountCurrency: string,
): GoalRow {
  const goalId = r.GoalId ?? "";
  return goalRow.parse({
    date: r.TimePeriod,
    campaignId: r.CampaignId,
    goalId,
    goalName: nameOr(r.Goal, `Microsoft Ads goal ${goalId}`),
    ...optional("goalType", r.GoalType),
    goalCategory: goalCategory(categories.get(goalId)),
    conversions: decimalCell(r.AllConversionsQualified),
    conversionsValue: decimalCell(r.AllRevenue),
    primaryConversions: decimalCell(r.ConversionsQualified),
    primaryConversionsValue: decimalCell(r.Revenue),
    currency: accountCurrency,
  });
}

/** Goal rows summed by campaign, day and goal. */
export function sumGoalRows(rows: readonly GoalRow[]): GoalRow[] {
  const out = new Map<string, GoalRow>();
  for (const row of rows) {
    const k = JSON.stringify([row.date, row.campaignId, row.goalId]);
    const seen = out.get(k);
    out.set(
      k,
      seen
        ? {
            ...seen,
            conversions: addDecimal(seen.conversions, row.conversions),
            conversionsValue: addDecimal(seen.conversionsValue, row.conversionsValue),
            primaryConversions: addDecimal(seen.primaryConversions, row.primaryConversions),
            primaryConversionsValue: addDecimal(
              seen.primaryConversionsValue,
              row.primaryConversionsValue,
            ),
          }
        : row,
    );
  }
  return [...out.values()];
}

export const adGroupRow = z.object({
  date,
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string().min(1),
  adGroupStatus: z.string().optional(),
  /** AdGroupType as a code; SEARCH where Microsoft leaves it blank. */
  adGroupType: code,
  ...core,
  currency,
});
export type AdGroupRow = z.infer<typeof adGroupRow>;

export const AD_GROUP_COLUMNS = [
  "TimePeriod",
  "CampaignId",
  "AdGroupId",
  "AdGroupName",
  "Status",
  "AdGroupType",
  "CurrencyCode",
  ...CORE_COLUMNS,
] as const;

export function toAdGroupRow(r: Record<string, string>): AdGroupRow {
  return adGroupRow.parse({
    date: r.TimePeriod,
    campaignId: r.CampaignId,
    adGroupId: r.AdGroupId,
    adGroupName: nameOr(r.AdGroupName, `Microsoft Ads ad group ${r.AdGroupId ?? ""}`),
    ...optional("adGroupStatus", r.Status),
    adGroupType: toCode(r.AdGroupType) || "SEARCH",
    ...coreOf(r),
    currency: r.CurrencyCode,
  });
}

export const keywordRow = z.object({
  date,
  campaignId: id,
  adGroupId: id,
  /** KeywordId; unique within its ad group, as Google's criterion id is. */
  criterionId: id,
  keywordText: z.string().min(1).max(500),
  /** BidMatchType: EXACT, PHRASE or BROAD. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  keywordStatus: z.string().optional(),
  ...core,
  currency,
});
export type KeywordRow = z.infer<typeof keywordRow>;

export const KEYWORD_COLUMNS = [
  "TimePeriod",
  "CampaignId",
  "AdGroupId",
  "KeywordId",
  "Keyword",
  "BidMatchType",
  "KeywordStatus",
  "CurrencyCode",
  ...CORE_COLUMNS,
] as const;

/** A match type as Google's codes: Exact is EXACT. Empty for none. */
export function matchTypeCode(value: string | undefined): string {
  return toCode(value).slice(0, 31);
}

export function toKeywordRow(r: Record<string, string>): KeywordRow {
  return keywordRow.parse({
    date: r.TimePeriod,
    campaignId: r.CampaignId,
    adGroupId: r.AdGroupId,
    criterionId: r.KeywordId,
    // Microsoft's keyword text, kept within the warehouse's 500 characters (Microsoft allows 100).
    keywordText: nameOr(r.Keyword, `Keyword ${r.KeywordId ?? ""}`).slice(0, 500),
    matchType: matchTypeCode(r.BidMatchType) || "UNKNOWN",
    ...optional("keywordStatus", r.KeywordStatus),
    ...coreOf(r),
    currency: r.CurrencyCode,
  });
}
