/**
 * What each ad platform's conversions are made of, for one brand: every conversion action its
 * Google Ads, Meta, TikTok, LinkedIn and Choozle accounts in reports recorded over a range, with its category,
 * count and value, and Google's own headline total to check the parts against. Read from the conversion
 * re-cut (`wh.ad_conversion_action_daily`) with the same rules as `queryMetrics`: complete days
 * only, amounts converted to the brand's currency on each row's own day. Runs inside
 * withWorkspace, so RLS keeps it to one workspace.
 */
import {
  adCampaignDaily,
  adConversionActionDaily,
  adConversionActions,
  brands,
  connections,
  type ScopedTx,
} from "@backcast/db";
import Decimal from "decimal.js";
import { and, asc, between, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  addDays,
  dayIn,
  fxTable,
  QueryError,
  retentionWarning,
  syncedThrough,
  UUID,
  type QueryWarning,
} from "./query.ts";

const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

/** The platforms that land conversions by action. */
export const CONVERSION_PROVIDERS = [
  "google-ads",
  "meta-ads",
  "tiktok-ads",
  "linkedin-ads",
  "choozle",
  "microsoft-ads",
  "amazon-ads",
  "pinterest-ads",
  "snapchat-ads",
  "reddit-ads",
  "criteo",
  "adroll",
] as const;
export type ConversionProvider = (typeof CONVERSION_PROVIDERS)[number];

export interface ConversionActionLine {
  actionId: string;
  /** The platform's name for it now, or its id when the name hasn't landed. Platform text. */
  name: string;
  /** Google's ConversionActionCategory name; Meta's types are classified into the same names. */
  category: string;
  /** Exact decimal strings. Google attributes conversions fractionally. */
  conversions: string;
  /** In the brand's currency; null when a day's amount had no exchange rate. */
  value: string | null;
  /** Whether it adds up with the other lines: see `isAddable`. */
  addable: boolean;
}

/**
 * Platforms whose actions never count one conversion twice, so every one adds up: each Google
 * action is its own count, LinkedIn's website conversions happen on the site while its Lead Gen
 * Form leads happen on LinkedIn, and each Choozle pixel's post-click and post-view counts are
 * separate conversions.
 */
const DISJOINT_ACTIONS: ReadonlySet<string> = new Set([
  "google-ads",
  "linkedin-ads",
  "choozle",
  "microsoft-ads",
  "amazon-ads",
]);

/**
 * Whether an action adds up with the account's other actions. Meta reports one conversion under
 * several overlapping types (pixel, app, offline and their deduplicated `omni_` total) and custom
 * conversions that slice a pixel event, and TikTok's optimization events repeat its purchases
 * wherever an ad group optimizes for them: there only the types Backcast classifies add up.
 */
export function isAddable(provider: string, category: string): boolean {
  return DISJOINT_ACTIONS.has(provider) || category !== "DEFAULT";
}

export interface ConversionSource {
  connectionId: string;
  provider: ConversionProvider;
  /** The account's name, from the platform. */
  name: string;
  externalAccountId: string;
  /** Biggest first, within addable lines first. */
  actions: ConversionActionLine[];
  /** The addable lines summed. */
  total: { conversions: string; value: string | null };
  /**
   * The platform's own conversions total over the same days, from its campaign totals: Google's
   * `metrics.conversions` (primary actions only). Null for Meta, which has no such field.
   */
  headline: { conversions: string; value: string | null } | null;
}

export interface ConversionBreakdown {
  from: string;
  /** The last complete day read, as `queryMetrics` decides it. Before `from` when none is. */
  completeThrough: string;
  currency: string;
  timeZone: string;
  sources: ConversionSource[];
  /** `missing_fx_rate`, `sync_behind` and `data_retention`, as `queryMetrics` words them. */
  warnings: QueryWarning[];
}

interface Row {
  connectionId: string;
  key: string;
  day: string;
  currency: string;
  conversions: string;
  value: string;
}

/**
 * Every conversion action of the brand's Google Ads, Meta, TikTok and LinkedIn connections in reports, from `from`
 * through `to` (inclusive reporting days), cut to complete days.
 */
export async function conversionBreakdown(
  tx: ScopedTx,
  q: { brandId: string; from: string; to: string; now?: Date; whRetentionMonths?: number | null },
): Promise<ConversionBreakdown> {
  if (!UUID.test(q.brandId)) throw new QueryError(`${q.brandId} is not a brand id`);
  if (q.from > q.to) throw new QueryError("from is after to");
  const [brand] = await tx
    .select({ tz: brands.reportingTimeZone, currency: brands.reportingCurrency })
    .from(brands)
    .where(eq(brands.id, q.brandId));
  if (!brand) throw new QueryError(`brand ${q.brandId} not found`, "not_found");
  const accounts = await tx
    .select({
      id: connections.id,
      provider: connections.provider,
      name: connections.name,
      externalAccountId: connections.externalAccountId,
    })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, q.brandId),
        eq(connections.inReports, true),
        inArray(connections.provider, [...CONVERSION_PROVIDERS]),
      ),
    )
    .orderBy(asc(connections.provider), asc(connections.name), asc(connections.id));
  const ids = accounts.map((a) => a.id);

  const warnings: QueryWarning[] = [];
  const removed = retentionWarning(q.from, q.whRetentionMonths, q.now);
  if (removed) warnings.push(removed);
  const yesterday = addDays(dayIn(brand.tz, q.now ?? new Date()), -1);
  let to = q.to < yesterday ? q.to : yesterday;
  const tables = new Set([adConversionActionDaily, adCampaignDaily]);
  for (const behind of await syncedThrough(tx, ids, tables)) {
    if (behind.completeThrough >= to) continue;
    warnings.push({ code: "sync_behind", ...behind });
  }
  for (const w of warnings) {
    if (w.code === "sync_behind" && w.completeThrough < to) to = w.completeThrough;
  }
  const empty = { from: q.from, completeThrough: to, currency: brand.currency, timeZone: brand.tz };
  if (ids.length === 0 || to < q.from) return { ...empty, sources: [], warnings };

  const a = adConversionActionDaily;
  const actionRows = await tx
    .select({
      connectionId: a.connectionId,
      key: a.actionId,
      day: sql<string>`${a.date}::text`,
      currency: a.currency,
      category: a.actionCategory,
      conversions: sql<string>`sum(${a.conversions})::text`,
      value: sql<string>`sum(${a.conversionsValue})::text`,
    })
    .from(a)
    .where(and(inArray(a.connectionId, ids), between(a.date, q.from, to)))
    .groupBy(a.connectionId, a.actionId, a.date, a.currency, a.actionCategory);
  const c = adCampaignDaily;
  const headlineRows = await tx
    .select({
      connectionId: c.connectionId,
      key: sql<string>`''`,
      day: sql<string>`${c.date}::text`,
      currency: c.currency,
      conversions: sql<string>`sum(${c.conversions})::text`,
      value: sql<string>`coalesce(sum(${c.conversionsValue}), 0)::text`,
    })
    .from(c)
    .where(and(inArray(c.connectionId, ids), between(c.date, q.from, to), isNotNull(c.conversions)))
    .groupBy(c.connectionId, c.date, c.currency);
  const names = new Map(
    (
      await tx
        .select({
          connectionId: adConversionActions.connectionId,
          actionId: adConversionActions.actionId,
          name: adConversionActions.name,
        })
        .from(adConversionActions)
        .where(inArray(adConversionActions.connectionId, ids))
    ).map((r) => [`${r.connectionId}\u0000${r.actionId}`, r.name]),
  );

  // Exchange rates for every currency and day an amount is in.
  const currencies = new Set([...actionRows, ...headlineRows].map((r) => r.currency));
  const rates = await fxTable(tx, currencies, brand.currency, q.from, to);
  const missing = new Map<string, string>();
  /** Sums conversions, and values converted on each row's day; null value once a rate is missing. */
  const sum = (rows: readonly Row[]) => {
    let conversions = new D(0);
    let value: Decimal | null = new D(0);
    for (const r of rows) {
      conversions = conversions.plus(r.conversions);
      const amount = new D(r.value);
      if (amount.isZero()) continue;
      // Every day's rate is looked up, so the first day without one is the one named.
      const rate = rates.convert(r.day, r.currency);
      if (rate === null) {
        const first = missing.get(r.currency);
        if (first === undefined || r.day < first) missing.set(r.currency, r.day);
        value = null;
      } else if (value !== null) value = value.plus(amount.times(rate));
    }
    return { conversions, value };
  };

  const sources: ConversionSource[] = [];
  for (const account of accounts) {
    const provider = account.provider as ConversionProvider;
    const mine = actionRows.filter((r) => r.connectionId === account.id);
    const grouped = new Map<string, typeof mine>();
    for (const r of mine) grouped.set(r.key, [...(grouped.get(r.key) ?? []), r]);
    const lines = [...grouped].map(([actionId, rows]) => {
      // An action recategorized mid-range reads as its latest category.
      const latest = rows.reduce((x, y) => (y.day > x.day ? y : x));
      const s = sum(rows);
      return {
        actionId,
        name: names.get(`${account.id}\u0000${actionId}`) ?? actionId,
        category: latest.category,
        conversions: s.conversions,
        value: s.value,
        addable: isAddable(provider, latest.category),
      };
    });
    lines.sort(
      (x, y) =>
        Number(y.addable) - Number(x.addable) ||
        y.conversions.comparedTo(x.conversions) ||
        x.name.localeCompare(y.name),
    );
    const addable = lines.filter((l) => l.addable);
    let total = new D(0);
    let totalValue: Decimal | null = new D(0);
    for (const l of addable) {
      total = total.plus(l.conversions);
      totalValue = totalValue === null || l.value === null ? null : totalValue.plus(l.value);
    }
    const headline = headlineRows.filter((r) => r.connectionId === account.id);
    const head = provider === "google-ads" && headline.length > 0 ? sum(headline) : null;
    sources.push({
      connectionId: account.id,
      provider,
      name: account.name,
      externalAccountId: account.externalAccountId,
      actions: lines.map((l) => ({
        ...l,
        conversions: l.conversions.toFixed(),
        value: l.value === null ? null : l.value.toFixed(),
      })),
      total: { conversions: total.toFixed(), value: totalValue?.toFixed() ?? null },
      headline: head
        ? { conversions: head.conversions.toFixed(), value: head.value?.toFixed() ?? null }
        : null,
    });
  }
  for (const [currency, date] of missing)
    warnings.push({ code: "missing_fx_rate", currency, date });
  return { ...empty, sources, warnings };
}
