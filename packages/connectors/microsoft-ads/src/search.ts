// Search terms (the search query performance report), capped per ad group and day as Google's are
// (ADR 0035): each ad group's day keeps its top terms by spend and by impressions and folds the rest
// into one `(other)` row, so the terms still add up to everything Microsoft reported.

import { z } from "zod";
import {
  addDecimal,
  compareDecimal,
  type Core,
  core,
  coreOf,
  CORE_COLUMNS,
  currency,
  matchTypeCode,
  sumByKey,
} from "./rows.ts";

/** The folded tail's search term. */
export const OTHER = "(other)";
/** The longest search term kept as its own row; a longer one is folded. */
export const MAX_TERM_LENGTH = 1000;
/** The most UTF-8 bytes a kept term may take, so its raw row key stays under the 2,000 allowed. */
export const MAX_TERM_BYTES = 1500;
/** Search terms kept per ad group and day by spend, and again by impressions. */
export const TERMS_KEPT = 200;

export const searchTermRow = z
  .object({
    date: z.iso.date(),
    campaignId: z.string().regex(/^\d{1,20}$/),
    adGroupId: z.string().regex(/^\d{1,20}$/),
    /** `term`, or `other` for the one row each ad group's day folds its tail into. */
    kind: z.enum(["term", "other"]),
    searchTerm: z.string().min(1).max(MAX_TERM_LENGTH),
    /** DeliveredMatchType: EXACT, PHRASE or BROAD. Empty on the folded row, which mixes them. */
    matchType: z.string().regex(/^([A-Z][A-Z_]{0,30})?$/),
    ...core,
    currency,
  })
  .refine((r) => r.kind === "term" || (r.searchTerm === OTHER && r.matchType === ""), {
    message: 'the folded tail has search term "(other)" and no match type',
  });
export type SearchTermRow = z.infer<typeof searchTermRow>;

export const SEARCH_TERM_COLUMNS = [
  "TimePeriod",
  "CampaignId",
  "AdGroupId",
  "SearchQuery",
  "DeliveredMatchType",
  ...CORE_COLUMNS,
] as const;

export interface Term extends Core {
  date: string;
  campaignId: string;
  adGroupId: string;
  kind: "term";
  searchTerm: string;
  matchType: string;
  currency: string;
}

/**
 * A report row, before capping. The report has no currency column: every amount is in the
 * account's currency, which the caller passes.
 */
export function toSearchTerm(r: Record<string, string>, accountCurrency: string): Term {
  return {
    date: r.TimePeriod ?? "",
    campaignId: r.CampaignId ?? "",
    adGroupId: r.AdGroupId ?? "",
    kind: "term",
    searchTerm: (r.SearchQuery ?? "").trim(),
    matchType: matchTypeCode(r.DeliveredMatchType),
    ...coreOf(r),
    currency: accountCurrency,
  };
}

const encoder = new TextEncoder();
const storable = (t: Term) =>
  t.searchTerm.length > 0 &&
  t.searchTerm.length <= MAX_TERM_LENGTH &&
  encoder.encode(t.searchTerm).length <= MAX_TERM_BYTES &&
  t.searchTerm !== OTHER;

/**
 * Sums the report's rows by term (Microsoft splits a term by the keyword and ad it matched), then
 * keeps each ad group's day's top `limit` terms by spend and its top `limit` by impressions, and
 * folds the rest into one `(other)` row. Only terms with some of a measure rank on it. An empty or
 * overlong term is always folded.
 */
export function capSearchTerms(terms: readonly Term[], limit = TERMS_KEPT): SearchTermRow[] {
  const summed = sumByKey(terms, (t) => [t.campaignId, t.adGroupId, t.searchTerm, t.matchType]);
  const groups = new Map<string, Term[]>();
  for (const t of summed) {
    const key = JSON.stringify([t.date, t.campaignId, t.adGroupId]);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const out: SearchTermRow[] = [];
  for (const group of groups.values()) {
    const keep = new Set<Term>();
    for (const ranked of [
      group
        .filter((t) => compareDecimal(t.spend, "0") > 0)
        .sort((a, b) => compareDecimal(b.spend, a.spend)),
      group.filter((t) => t.impressions > 0).sort((a, b) => b.impressions - a.impressions),
    ]) {
      for (const t of ranked.filter(storable).slice(0, limit)) keep.add(t);
    }
    // In the order Microsoft sent them, so runs are stable.
    out.push(...group.filter((t) => keep.has(t)).map((t) => searchTermRow.parse(t)));
    const [first, ...rest] = group.filter((t) => !keep.has(t));
    if (first === undefined) continue;
    out.push(
      searchTermRow.parse(
        rest.reduce(
          (sum, t) => ({
            ...sum,
            impressions: sum.impressions + t.impressions,
            clicks: sum.clicks + t.clicks,
            spend: addDecimal(sum.spend, t.spend),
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
