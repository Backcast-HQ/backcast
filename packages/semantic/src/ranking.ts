/**
 * A dimension's ranking input (ADR 0043, Decision 7): the measure that says how much each of its
 * values matters, set per dimension family, as ADR 0033's caps rank pages by views. Sessions for
 * GA4's session dimensions, page views for a page, event count for an event, spend for an ad
 * dimension, net sales for a store's, clicks for organic search, 7-day views for a post's. The Fields page's preview, and
 * later the list of values without a name, read each source's values by it.
 *
 * Each source is read on its own, by its own input: a dimension two sources have (a country on
 * GA4 and Shopify) is ranked by sessions on one and net sales on the other, and never added.
 */
import type { ScopedTx } from "@backcast/db";
import { and, eq, isNull } from "drizzle-orm";
import { connectionFieldPicks, connections } from "@backcast/db";
import { isPickedDimensionKey, matchKey, providerKeyPart, type LookupEntry } from "@backcast/core";
import Decimal from "decimal.js";
import { COLUMN_DIMENSIONS, catalogInputs } from "./bindings.ts";
import { getMetric } from "./catalog.ts";
import { pickedDimensionReads } from "./picked.ts";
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
  // A post's values by its views a week in (ADR 0052), else by how many posts went out.
  [/^post\./, ["post_views_7d", "social_posts_published"]],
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

/** A dimension the Fields page offers, with the sources that carry it. */
export interface BrandDimension {
  dimension: string;
  sources: string[];
  /** A picked dimension's label, as its platform last gave it (ADR 0044). Data, never markup. */
  label?: string;
}

/**
 * The column dimensions a brand's sources in reports carry, each with those sources, sorted, as
 * the Fields page offers them (ADR 0043): every dimension of every source the brand has. With
 * source fields on, then each dimension a connection in reports picked (ADR 0044), under its one
 * source, by key: every source dimension can be read by a field, a lookup or a custom metric.
 */
export async function brandDimensions(tx: ScopedTx, brandId: string): Promise<BrandDimension[]> {
  const providers = new Set(
    (
      await tx
        .select({ provider: connections.provider })
        .from(connections)
        .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)))
    ).map((c) => c.provider),
  );
  const builtIn = [...dimensionSources()].flatMap(([dimension, all]) => {
    const sources = [...all].filter((p) => providers.has(p)).sort();
    return sources.length > 0 ? [{ dimension, sources }] : [];
  });
  return [...builtIn, ...(await pickedDimensions(tx, brandId))];
}

/** Each dimension the brand's connections in reports picked, by key, labeled as last picked. */
async function pickedDimensions(tx: ScopedTx, brandId: string): Promise<BrandDimension[]> {
  const rows = await tx
    .select({ provider: connections.provider, fields: connectionFieldPicks.fields })
    .from(connectionFieldPicks)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionFieldPicks.workspaceId),
        eq(connections.id, connectionFieldPicks.connectionId),
      ),
    )
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.inReports, true),
        isNull(connections.removedAt),
      ),
    );
  const out = new Map<string, BrandDimension>();
  for (const row of rows) {
    for (const field of row.fields) {
      // A dimension's key names its source: never offered under another.
      if (
        field.kind !== "dimension" ||
        !field.key.startsWith(`${providerKeyPart(row.provider)}.`)
      ) {
        continue;
      }
      if (!out.has(field.key)) {
        out.set(field.key, { dimension: field.key, sources: [row.provider], label: field.label });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.dimension.localeCompare(b.dimension));
}

/** A picked dimension's ranking inputs, most fitting first, among what its pick lands with. */
const PICKED_RANKING = ["sessions", "event_count", "spend", "impressions", "clicks", "orders"];

/**
 * The metric that ranks a dimension's values on one source: a built-in one's by its family
 * (`rankingInput`), a picked one's (ADR 0044) by the standard metrics its pick lands with on the
 * brand's connections of that source.
 */
async function rankingInputOn(
  tx: ScopedTx,
  connectionIds: readonly string[],
  dimension: string,
  provider: string,
): Promise<string | null> {
  if (!isPickedDimensionKey(dimension)) return rankingInput(dimension, provider);
  const [pick] = await pickedDimensionReads(tx, connectionIds, [dimension]);
  const keys = Object.keys(pick?.familyMetrics ?? {}).filter((k) => getMetric(k));
  return PICKED_RANKING.find((k) => keys.includes(k)) ?? keys.sort()[0] ?? null;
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
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)));
  const providers = [...new Set(accounts.map((c) => c.provider))].sort();
  const out: RankedValues[] = [];
  for (const platform of providers) {
    const ids = accounts.filter((a) => a.provider === platform).map((a) => a.id);
    const metric = await rankingInputOn(tx, ids, dimension, platform);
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
 * The query for a lookup's values on a brand: its dimension on the source's own connections, by the
 * dimension's ranking input there. Null when the source has none, or no connection in reports.
 */
async function lookupQuery(
  tx: ScopedTx,
  brandId: string,
  lookup: { source: string; dimension: string },
  from: string,
  to: string,
  now?: Date,
) {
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
  const metric = await rankingInputOn(
    tx,
    own.map((a) => a.id),
    lookup.dimension,
    provider,
  );
  if (!metric || !getMetric(metric)) return null;
  const query = {
    brandId,
    metrics: [metric],
    from,
    to,
    groupBy: lookup.dimension,
    connectionIds: own.map((a) => a.id),
    ...(now ? { now } : {}),
  };
  return { metric, query };
}

/**
 * Whether a brand's own data has each of a lookup's values, over `from`..`to`: a test for a key,
 * matched as the lookup matches. What someone who can't see every brand may be shown of a lookup the
 * whole workspace shares (ADR 0060), whose other entries name other brands' campaigns. None when
 * the brand has nothing to read them from.
 */
export async function brandHasValue(
  tx: ScopedTx,
  brandId: string,
  lookup: { source: string; dimension: string },
  from: string,
  to: string,
  now?: Date,
): Promise<(key: string) => boolean> {
  const base = await lookupQuery(tx, brandId, lookup, from, to, now);
  if (!base) return () => false;
  const { rows } = await queryMetrics(tx, { ...base.query, granularity: "total" });
  const seen = new Set(
    rows.flatMap((r) => {
      const value = r.dimensions?.[lookup.dimension];
      return value ? [matchKey(value)] : [];
    }),
  );
  return (key) => seen.has(matchKey(key));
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
  const base = await lookupQuery(tx, brandId, lookup, from, to, now);
  if (!base) return null;
  const { metric, query } = base;
  const totals = await queryMetrics(tx, { ...query, granularity: "total" });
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
      ...query,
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
