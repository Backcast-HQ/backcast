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
