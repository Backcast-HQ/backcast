/**
 * A dimension's ranking input (ADR 0043, Decision 7): the measure that says how much each of its
 * values matters, set per dimension family, as ADR 0033's caps rank pages by views. Sessions for
 * GA4's session dimensions, page views for a page, event count for an event, spend for an ad
 * dimension, net sales for a store's, clicks for organic search. The Fields page's preview, and
 * later the list of values without a name, read each source's values by it.
 *
 * Each source is read on its own, by its own input: a dimension two sources have (a country on
 * GA4 and Shopify) is ranked by sessions on one and net sales on the other, and never added.
 */
import type { ScopedTx } from "@backcast/db";
import { and, eq } from "drizzle-orm";
import { connections } from "@backcast/db";
import { matchKey, type LookupEntry } from "@backcast/core";
import Decimal from "decimal.js";
import { COLUMN_DIMENSIONS, catalogInputs } from "./bindings.ts";
import { getMetric } from "./catalog.ts";
import { queryMetrics } from "./query.ts";
import { partDimensions } from "./reference.ts";

/** Candidates per dimension family, most fitting first. */
const FAMILY: readonly [RegExp, readonly string[]][] = [
  [/^web\.page$/, ["page_views", "event_count"]],
  [/^web\.event_name$/, ["event_count"]],
  [/^web\.item_/, ["event_count", "page_views", "sessions"]],
  [/^(web|geo)\./, ["sessions", "revenue", "page_views"]],
  [/^(ad\.|campaign_)/, ["spend", "impressions"]],
  [/^(product|order|customer)\./, ["revenue", "orders"]],
  [/^search\./, ["search_clicks", "search_impressions"]],
  [/^email\./, ["email_recipients", "email_clicks"]],
  [/^social\./, ["social_video_views", "social_impressions"]],
];

const cache = new Map<string, string | null>();

/**
 * The metric that ranks a dimension's values on one source, or null when no candidate splits by
 * the dimension there.
 */
export function rankingInput(dimension: string, provider: string): string | null {
  const id = `${dimension}\u0000${provider}`;
  const known = cache.get(id);
  if (known !== undefined) return known;
  const candidates = FAMILY.find(([re]) => re.test(dimension))?.[1] ?? [];
  const found =
    candidates.find((metric) => partDimensions(metric, false).get(dimension)?.includes(provider)) ??
    null;
  cache.set(id, found);
  return found;
}

let carriedBy: Map<string, Set<string>> | null = null;

/** Each column dimension, with every source whose bindings carry it for some catalog input. */
function dimensionSources(): Map<string, Set<string>> {
  if (carriedBy) return carriedBy;
  const out = new Map<string, Set<string>>();
  for (const input of catalogInputs()) {
    for (const attributed of [false, true]) {
      for (const [d, providers] of partDimensions(input, attributed)) {
        if (!COLUMN_DIMENSIONS.has(d)) continue;
        const set = out.get(d) ?? new Set<string>();
        for (const p of providers) set.add(p);
        out.set(d, set);
      }
    }
  }
  carriedBy = out;
  return out;
}

/**
 * The column dimensions a brand's sources in reports carry, each with those sources, sorted, as
 * the Fields page offers them (ADR 0043): every dimension of every source the brand has.
 */
export async function brandDimensions(
  tx: ScopedTx,
  brandId: string,
): Promise<{ dimension: string; sources: string[] }[]> {
  const providers = new Set(
    (
      await tx
        .select({ provider: connections.provider })
        .from(connections)
        .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
    ).map((c) => c.provider),
  );
  return [...dimensionSources()].flatMap(([dimension, all]) => {
    const sources = [...all].filter((p) => providers.has(p)).sort();
    return sources.length > 0 ? [{ dimension, sources }] : [];
  });
}

export interface RankedValues {
  /** The source, a provider. */
  platform: string;
  /** The ranking input, a catalog metric key. */
  metric: string;
  /** Each value with its total of the input, biggest first; null value is "(not set)". */
  rows: { value: string | null; total: string | null }[];
}

/** The most values one source's list holds. */
export const MAX_RANKED = 500;

/**
 * Each of a brand's sources with a dimension, and the dimension's values on it over `from`..`to`,
 * ranked by the source's own input. Read through the query, so RLS, complete periods and FX hold.
 */
export async function rankedValues(
  tx: ScopedTx,
  brandId: string,
  dimension: string,
  from: string,
  to: string,
  now?: Date,
): Promise<RankedValues[]> {
  const providers = [
    ...new Set(
      (
        await tx
          .select({ provider: connections.provider })
          .from(connections)
          .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
      ).map((c) => c.provider),
    ),
  ].sort();
  const out: RankedValues[] = [];
  for (const platform of providers) {
    const metric = rankingInput(dimension, platform);
    if (!metric || !getMetric(metric)) continue;
    const result = await queryMetrics(tx, {
      brandId,
      metrics: [metric],
      from,
      to,
      granularity: "total",
      groupBy: dimension,
      filter: [{ dimension: "platform", values: [platform] }],
      ...(now ? { now } : {}),
    });
    const rows = result.rows
      .map((r) => ({ value: r.dimensions?.[dimension] ?? null, total: r.values[metric] ?? null }))
      .filter((r) => r.total !== null && Number(r.total) !== 0)
      .sort((a, b) => Number(b.total) - Number(a.total))
      .slice(0, MAX_RANKED);
    if (rows.length > 0) out.push({ platform, metric, rows });
  }
  return out;
}

/** The most values without a name the list holds (ADR 0043, Decision 7). */
export const MAX_UNNAMED_LISTED = 100;

export interface UnnamedValues {
  /** The ranking input, a catalog metric key. */
  metric: string;
  /** Its total over the days, every value of the lookup's source included, "(not set)" too. */
  total: string;
  /** Its total over the values with no entry. */
  unnamedTotal: string;
  /** How many values have no entry, listed or not. */
  unnamedCount: number;
  /** The values with no entry, biggest first, each with its total and the days it was seen. */
  values: { value: string; total: string; days: number }[];
}

/**
 * A lookup's values without a name (ADR 0043, Decision 7): its source's values of its dimension
 * over `from`..`to`, ranked by the dimension's ranking input on that source, with the matched
 * keys dropped (ignoring case and surrounding spaces, as matching does), and the days each was
 * seen. Read through the query on the source's own connections, so RLS, complete periods and FX
 * hold and nothing is added across sources. Null when the source has no ranking input for the
 * dimension or no connection in reports.
 */
export async function unnamedValues(
  tx: ScopedTx,
  brandId: string,
  lookup: { source: string; dimension: string; entries: readonly LookupEntry[] },
  from: string,
  to: string,
  now?: Date,
): Promise<UnnamedValues | null> {
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)));
  const own = accounts.filter(
    (a) =>
      a.provider === lookup.source ||
      lookup.source.toLowerCase() === `connection:${a.id.toLowerCase()}`,
  );
  const provider = own[0]?.provider;
  if (!provider) return null;
  const metric = rankingInput(lookup.dimension, provider);
  if (!metric || !getMetric(metric)) return null;
  const base = {
    brandId,
    metrics: [metric],
    from,
    to,
    groupBy: lookup.dimension,
    connectionIds: own.map((a) => a.id),
    ...(now ? { now } : {}),
  };
  const totals = await queryMetrics(tx, { ...base, granularity: "total" });
  const named = new Set(lookup.entries.map((e) => matchKey(e.key)));
  let total = new Decimal(0);
  let unnamedTotal = new Decimal(0);
  const unnamed: { value: string; total: Decimal }[] = [];
  for (const row of totals.rows) {
    const value = row.dimensions?.[lookup.dimension] ?? null;
    const amount = new Decimal(row.values[metric] ?? 0);
    total = total.plus(amount);
    if (value === null || named.has(matchKey(value)) || amount.isZero()) continue;
    unnamedTotal = unnamedTotal.plus(amount);
    unnamed.push({ value, total: amount });
  }
  unnamed.sort((a, b) => b.total.comparedTo(a.total) || (a.value < b.value ? -1 : 1));
  const listed = unnamed.slice(0, MAX_UNNAMED_LISTED);
  // The days each listed value was seen: a day it had any of the input.
  const days = new Map<string, number>();
  if (listed.length > 0) {
    const byDay = await queryMetrics(tx, {
      ...base,
      granularity: "day",
      filter: [{ dimension: lookup.dimension, values: listed.map((v) => v.value) }],
    });
    for (const row of byDay.rows) {
      const value = row.dimensions?.[lookup.dimension];
      const amount = row.values[metric];
      if (!value || amount === null || amount === undefined || Number(amount) === 0) continue;
      days.set(value, (days.get(value) ?? 0) + 1);
    }
  }
  return {
    metric,
    total: total.toString(),
    unnamedTotal: unnamedTotal.toString(),
    unnamedCount: unnamed.length,
    values: listed.map((v) => ({
      value: v.value,
      total: v.total.toString(),
      days: days.get(v.value) ?? 0,
    })),
  };
}
