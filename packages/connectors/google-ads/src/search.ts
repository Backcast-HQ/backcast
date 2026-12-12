// Search detail (ADR 0035): keywords, search terms, conversion actions by ad group, and search
// impression share. Rows whose level has no ad group (Performance Max's search terms, a campaign's
// own impression share) carry an empty `adGroupId`, since a raw key column can't be null; the
// warehouse stores it as null.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import { readField } from "./gaql.ts";
import {
  addDecimal,
  core,
  coreOf,
  count,
  countOf,
  currency,
  doubleOf,
  rate,
  rateOf,
  text,
} from "./rows.ts";

export const keywordRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  /** A criterion id is unique only within its ad group. */
  criterionId: z.string().min(1),
  keywordText: z.string().min(1).max(500),
  /** EXACT, PHRASE or BROAD. */
  matchType: z.string().regex(/^[A-Z][A-Z_]{0,30}$/),
  keywordStatus: z.string().optional(),
  ...core,
  currency,
});
export type KeywordRow = z.infer<typeof keywordRow>;

export function toKeywordRow(result: unknown): KeywordRow {
  const status = text(result, "ad_group_criterion.status");
  return keywordRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    adGroupId: text(result, "ad_group.id"),
    criterionId: text(result, "ad_group_criterion.criterion_id"),
    keywordText: text(result, "ad_group_criterion.keyword.text"),
    matchType: text(result, "ad_group_criterion.keyword.match_type") || "UNKNOWN",
    ...(status ? { keywordStatus: status } : {}),
    ...coreOf(result),
    currency: text(result, "customer.currency_code"),
  });
}

/** The folded tail's search term. */
export const OTHER = "(other)";
/** The longest search term kept as its own row; a longer one is folded. */
export const MAX_TERM_LENGTH = 1000;
/** Search terms kept per ad group and day by spend, and again by impressions. */
export const TERMS_KEPT = 200;

export const searchTermRow = z
  .object({
    date: z.iso.date(),
    campaignId: z.string().min(1),
    /** Empty for Performance Max, whose search terms come per campaign. */
    adGroupId: z.string(),
    /** `term`, or `other` for the one row each ad group's day folds its tail into. */
    kind: z.enum(["term", "other"]),
    searchTerm: z.string().min(1).max(MAX_TERM_LENGTH),
    /**
     * segments.search_term_match_type (EXACT, NEAR_EXACT, PHRASE, NEAR_PHRASE, BROAD), or
     * PERFORMANCE_MAX. Empty on the folded row, which mixes them.
     */
    matchType: z.string().regex(/^([A-Z][A-Z_]{0,30})?$/),
    ...core,
    currency,
  })
  .refine((r) => r.kind === "term" || (r.searchTerm === OTHER && r.matchType === ""), {
    message: 'the folded tail has search term "(other)" and no match type',
  });
export type SearchTermRow = z.infer<typeof searchTermRow>;

function termOf(result: unknown, field: string, adGroupId: string, matchType: string) {
  return {
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    adGroupId,
    kind: "term" as const,
    searchTerm: text(result, field),
    matchType,
    ...coreOf(result),
    currency: text(result, "customer.currency_code"),
  };
}

/** A search_term_view result, before capping. */
export function toSearchTerm(result: unknown) {
  return termOf(
    result,
    "search_term_view.search_term",
    text(result, "ad_group.id"),
    text(result, "segments.search_term_match_type") || "UNKNOWN",
  );
}

/** A Performance Max campaign_search_term_view result, before capping. */
export function toPmaxSearchTerm(result: unknown) {
  return termOf(result, "campaign_search_term_view.search_term", "", "PERFORMANCE_MAX");
}

type Term = ReturnType<typeof termOf>;

/** The most UTF-8 bytes a kept term may take, so its raw row key stays under the 2,000 allowed. */
export const MAX_TERM_BYTES = 1500;
const encoder = new TextEncoder();

const storable = (t: Term) =>
  t.searchTerm.length > 0 &&
  t.searchTerm.length <= MAX_TERM_LENGTH &&
  encoder.encode(t.searchTerm).length <= MAX_TERM_BYTES &&
  t.searchTerm !== OTHER;

/**
 * Keeps each ad group's day's top `limit` search terms by spend and its top `limit` by
 * impressions, and folds the rest into one `(other)` row, as Search Console's queries are (ADR
 * 0032), so the terms still add up to everything Google reported. Only terms with some of a
 * measure rank on it. An empty or overlong term is always folded.
 */
export function capSearchTerms(terms: readonly Term[], limit = TERMS_KEPT): SearchTermRow[] {
  const groups = new Map<string, Term[]>();
  for (const t of terms) {
    const key = JSON.stringify([t.date, t.campaignId, t.adGroupId]);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const out: SearchTermRow[] = [];
  for (const group of groups.values()) {
    const keep = new Set<Term>();
    const cost = (t: Term) => BigInt(t.costMicros);
    for (const ranked of [
      group
        .filter((t) => cost(t) > 0n)
        .sort((a, b) => (cost(b) > cost(a) ? 1 : cost(b) < cost(a) ? -1 : 0)),
      group.filter((t) => t.impressions > 0).sort((a, b) => b.impressions - a.impressions),
    ]) {
      for (const t of ranked.filter(storable).slice(0, limit)) keep.add(t);
    }
    // In the order Google sent them, so runs are stable.
    out.push(...group.filter((t) => keep.has(t)).map((t) => searchTermRow.parse(t)));
    const tail = group.filter((t) => !keep.has(t));
    const first = tail[0];
    if (first === undefined) continue;
    out.push(
      searchTermRow.parse(
        tail.slice(1).reduce(
          (sum, t) => ({
            ...sum,
            impressions: sum.impressions + t.impressions,
            clicks: sum.clicks + t.clicks,
            costMicros: (BigInt(sum.costMicros) + BigInt(t.costMicros)).toString(),
            conversions: addDecimal(sum.conversions, t.conversions),
            conversionsValue: addDecimal(sum.conversionsValue, t.conversionsValue),
            allConversions: addDecimal(sum.allConversions, t.allConversions),
            allConversionsValue: addDecimal(sum.allConversionsValue, t.allConversionsValue),
          }),
          { ...first, kind: "other" as const, searchTerm: OTHER, matchType: "" },
        ),
      ),
    );
  }
  return out;
}

/** The days of a window in chunks of at most `days`, oldest first. */
export function chunkWindow(
  window: { from: string; to: string },
  days: number,
): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const day = 86_400_000;
  const end = Date.parse(`${window.to}T00:00:00Z`);
  for (let start = Date.parse(`${window.from}T00:00:00Z`); start <= end; start += days * day) {
    const stop = Math.min(start + (days - 1) * day, end);
    out.push({
      from: new Date(start).toISOString().slice(0, 10),
      to: new Date(stop).toISOString().slice(0, 10),
    });
  }
  return out;
}

export const adGroupActionRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  /** The action's resource name, customers/<id>/conversionActions/<id>. */
  conversionActionId: z.string().min(1),
  conversionActionName: z.string(),
  conversionActionCategory: z.string().regex(/^[A-Z][A-Z_]{0,60}$/),
  /** metrics.all_conversions and its value: primary and secondary actions. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /** metrics.conversions and its value: zero for a secondary action. */
  primaryConversions: decimalString,
  primaryConversionsValue: decimalString,
  currency,
});
export type AdGroupActionRow = z.infer<typeof adGroupActionRow>;

export function toAdGroupActionRow(result: unknown): AdGroupActionRow {
  return adGroupActionRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    adGroupId: text(result, "ad_group.id"),
    conversionActionId: text(result, "segments.conversion_action"),
    conversionActionName: text(result, "segments.conversion_action_name"),
    conversionActionCategory: text(result, "segments.conversion_action_category") || "DEFAULT",
    conversions: doubleOf(result, "metrics.all_conversions"),
    conversionsValue: doubleOf(result, "metrics.all_conversions_value"),
    primaryConversions: doubleOf(result, "metrics.conversions"),
    primaryConversionsValue: doubleOf(result, "metrics.conversions_value"),
    currency: text(result, "customer.currency_code"),
  });
}

/**
 * The bounds Google reports instead of a value: a search impression share under 10% comes back as
 * 0.0999, and a share lost to budget or rank over 90% as 0.9001. Landed as sent; the warehouse
 * marks such a day.
 */
export const SHARE_BOUNDS = { share: "0.0999", lost: "0.9001" } as const;

export const searchShareRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty on a campaign's own row. */
  adGroupId: z.string(),
  /** Google Search network impressions: the share's numerator. */
  impressions: count,
  searchImpressionShare: rate,
  budgetLostShare: rate,
  rankLostShare: rate,
});
export type SearchShareRow = z.infer<typeof searchShareRow>;

/**
 * A row of the share query, or null where Google reports no share (no Search impressions, or a
 * campaign type without it): that's no data, not 0. When the share is there and a lost share
 * isn't, Google lost none to it.
 */
export function toSearchShareRow(result: unknown, level: "campaign" | "ad_group") {
  const share = readField(result, "metrics.search_impression_share");
  if (share === undefined || share === null) return null;
  return searchShareRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    adGroupId: level === "ad_group" ? text(result, "ad_group.id") : "",
    impressions: countOf(result, "metrics.impressions"),
    searchImpressionShare: rateOf(result, "metrics.search_impression_share"),
    budgetLostShare: rateOf(result, "metrics.search_budget_lost_impression_share"),
    rankLostShare: rateOf(result, "metrics.search_rank_lost_impression_share"),
  });
}
