/**
 * Reads catalog metrics for one brand from `wh` (ADR 0009): picks the brand's connections that
 * are in reports, sums each bound input per day, converts amounts to the brand's currency on
 * each day's rate, then aggregates per period with the catalog's rules (rates as ratios of sums).
 * Runs inside withWorkspace, so RLS keeps it to one workspace.
 */
import {
  brands,
  connections,
  fxRates,
  getPurchaseActions,
  syncState,
  type ScopedTx,
} from "@backcast/db";
import { mappings } from "@backcast/warehouse";
import { MAX_QUERY_DAYS } from "@backcast/core";
import Decimal from "decimal.js";
import { and, between, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { aggregate, type DailyValues } from "./aggregate.ts";
import { resolveInput, type Binding } from "./bindings.ts";
import {
  getMetric,
  inputsOf,
  REVENUE_BASES,
  REVENUE_SCOPES,
  type RevenueBasis,
  type RevenueScope,
} from "./catalog.ts";

const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

export const GRANULARITIES = ["day", "week", "month", "total"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

/** The longest range one query reads, in days: the wire's limit, shared. */
export { MAX_QUERY_DAYS };

export interface MetricQuery {
  brandId: string;
  metrics: readonly string[];
  /** Inclusive reporting days, YYYY-MM-DD. */
  from: string;
  to: string;
  granularity: Granularity;
  /** For revenue and orders, and every rate built from them. Default: the whole store. */
  revenueScope?: RevenueScope;
  /** What whole-store revenue counts, and every rate built on it. Default: net sales. */
  revenueBasis?: RevenueBasis;
  /** The current time, for tests. Default: now. */
  now?: Date;
  /**
   * The rows to answer, in order, inside `from`..`to`, instead of splitting by `granularity`. A
   * comparison uses this to answer the main query's own periods, shifted, so its rows line up.
   */
  periods?: readonly { from: string; to: string }[];
}

export type QueryWarning =
  /** A requested metric reads an input that has no binding yet. */
  | { code: "unbound_metric"; metric: string; input: string; reason: string }
  /**
   * An attributed value adds up purchases from more than one ad platform, and each platform credits
   * itself, so one purchase two platforms claim counts twice (ADR 0009). Read it by provider.
   */
  | { code: "attribution_overlap"; metric: string; providers: string[] }
  | { code: "missing_fx_rate"; currency: string; date: string }
  | { code: "time_zone_mismatch"; connectionId: string; timeZone: string }
  /** A stream feeding the answer has synced only through `completeThrough`: rows stop there. */
  | { code: "sync_behind"; connectionId: string; stream: string; completeThrough: string };

export interface PeriodRow {
  from: string;
  to: string;
  /** Exact decimal strings; null where there is no data or a rate's denominator is zero. */
  values: Record<string, string | null>;
}

export interface MetricResult {
  /**
   * Periods from `from` through `completeThrough`. The first and last may be partial weeks or
   * months; each says its own range.
   */
  rows: PeriodRow[];
  /**
   * The last day reported: the earliest of `to`, yesterday in the brand's zone, and the oldest day
   * the streams feeding the answer have synced through (each one that holds it back is a
   * `sync_behind` warning), so a day still filling in is never reported. Earlier than `from` when
   * nothing in range has finished.
   */
  completeThrough: string;
  currency: string;
  timeZone: string;
  warnings: QueryWarning[];
}

/** A query that can't be answered as asked: `not_found` when its brand isn't there. */
export class QueryError extends Error {
  override name = "QueryError";
  constructor(
    message: string,
    readonly reason: "invalid" | "not_found" = "invalid",
  ) {
    super(message);
  }
}

/** A day's summed value, or a marker that some amount on it had no FX rate. */
type DayValue = Decimal | "no_fx";

export async function queryMetrics(tx: ScopedTx, query: MetricQuery): Promise<MetricResult> {
  const scope = query.revenueScope ?? "whole_store";
  checkQuery(query);
  const [brand] = await tx
    .select({
      tz: brands.reportingTimeZone,
      currency: brands.reportingCurrency,
      leadEvents: brands.leadEvents,
    })
    .from(brands)
    .where(eq(brands.id, query.brandId));
  if (!brand) throw new QueryError(`brand ${query.brandId} not found`, "not_found");
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(and(eq(connections.brandId, query.brandId), eq(connections.inReports, true)));
  const ids = accounts.map((r) => r.id);
  // Only an attributed query reads them, and only actions on connections in reports count: with
  // none of those, attributed values have no source rather than reading 0.
  const purchaseActions =
    scope === "attributed"
      ? (await getPurchaseActions(tx, query.brandId)).filter((p) => ids.includes(p.connectionId))
      : [];

  const warnings: QueryWarning[] = [];
  const inputs = new Set(query.metrics.flatMap((key) => inputsOf(metricOf(key))));
  const unbound = new Set<string>();
  const bound = new Map<string, readonly Binding[]>();
  for (const input of inputs) {
    const resolved = resolveInput(input, scope, query.revenueBasis ?? "net", {
      leadEvents: brand.leadEvents,
      purchaseActions,
    });
    if ("unbound" in resolved) {
      unbound.add(input);
      for (const metric of query.metrics) {
        if (inputsOf(metricOf(metric)).includes(input)) {
          warnings.push({ code: "unbound_metric", metric, input, reason: resolved.unbound });
        }
      }
      continue;
    }
    bound.set(input, resolved.bindings);
  }
  // Attributed purchases from more than one platform in reports overlap: say so on each metric.
  const reporting = new Map(accounts.map((a) => [a.id, a.provider]));
  const providers = [
    ...new Set(purchaseActions.flatMap((p) => reporting.get(p.connectionId) ?? [])),
  ].sort();
  if (providers.length > 1) {
    for (const metric of query.metrics) {
      const reads = inputsOf(metricOf(metric)).filter((i) => i === "orders" || i === "revenue");
      if (reads.some((i) => bound.has(i))) {
        warnings.push({ code: "attribution_overlap", metric, providers });
      }
    }
  }

  // Complete periods only: through yesterday in the brand's zone, and no further than every
  // stream feeding the answer has synced.
  const yesterday = addDays(dayIn(brand.tz, query.now ?? new Date()), -1);
  const tables = new Set([...bound.values()].flat().map((b) => b.table));
  let to = query.to < yesterday ? query.to : yesterday;
  for (const behind of await syncedThrough(tx, ids, tables)) {
    if (behind.completeThrough >= to) continue;
    warnings.push({ code: "sync_behind", ...behind });
  }
  for (const w of warnings) {
    if (w.code === "sync_behind" && w.completeThrough < to) to = w.completeThrough;
  }
  const empty = { currency: brand.currency, timeZone: brand.tz, completeThrough: to };
  if (to < query.from) return { ...empty, rows: [], warnings };

  const sums = new Map<string, Map<string, Map<string, Decimal>>>(); // input -> day -> currency
  const zones = new Map<string, Set<string>>(); // connection -> source zones not the brand's
  for (const [input, bindings] of bound) {
    const days = new Map<string, Map<string, Decimal>>();
    sums.set(input, days);
    if (ids.length === 0) continue;
    for (const binding of bindings) {
      for (const row of await readBinding(tx, binding, ids, query.from, to)) {
        if (row.source_tz !== null && row.source_tz !== brand.tz) {
          const seen = zones.get(row.connection_id) ?? new Set<string>();
          zones.set(row.connection_id, seen.add(row.source_tz));
        }
        const byCurrency = days.get(row.day) ?? new Map<string, Decimal>();
        days.set(row.day, byCurrency);
        const currency = row.currency ?? brand.currency; // counts need no conversion
        byCurrency.set(currency, (byCurrency.get(currency) ?? new D(0)).plus(row.value));
      }
    }
  }
  for (const [connectionId, seen] of zones) {
    for (const timeZone of [...seen].sort()) {
      warnings.push({ code: "time_zone_mismatch", connectionId, timeZone });
    }
  }

  const rates = await fxTable(tx, sums, brand.currency, query.from, to);
  const missing = new Map<string, string>(); // currency -> first day without a rate
  const daily = new Map<string, Map<string, DayValue>>();
  for (const [input, days] of sums) {
    const converted = new Map<string, DayValue>();
    daily.set(input, converted);
    for (const [day, byCurrency] of days) {
      let total: DayValue = new D(0);
      for (const [currency, amount] of byCurrency) {
        if (amount.isZero()) continue; // nothing to convert
        const rate = rates.convert(day, currency);
        if (rate === null) {
          const first = missing.get(currency);
          if (first === undefined || day < first) missing.set(currency, day);
          total = "no_fx";
        } else if (total !== "no_fx") {
          total = total.plus(amount.times(rate));
        }
      }
      converted.set(day, total);
    }
  }
  for (const [currency, date] of missing) {
    warnings.push({ code: "missing_fx_rate", currency, date });
  }

  const asked = query.periods
    ? query.periods
        .filter((p) => p.from <= to)
        .map((p) => ({ from: p.from, to: p.to < to ? p.to : to }))
    : periods(query.from, to, query.granularity);
  const rows = asked.map((period) => ({
    ...period,
    values: Object.fromEntries(
      query.metrics.map((key) => [key, valueFor(key, period, daily, unbound)]),
    ),
  }));
  return { ...empty, rows, warnings };
}

/**
 * How far each stream landing these tables has synced, across the brand's enabled connections
 * (sync_state.complete_through). A stream that has never finished a clean run has landed nothing,
 * so it holds nothing back.
 */
export async function syncedThrough(
  tx: ScopedTx,
  ids: readonly string[],
  tables: ReadonlySet<PgTable>,
): Promise<{ connectionId: string; stream: string; completeThrough: string }[]> {
  const feeding = mappings.allMappings.filter((m) => tables.has(m.table));
  if (ids.length === 0 || feeding.length === 0) return [];
  const rows = await tx
    .select({
      connectionId: syncState.connectionId,
      stream: syncState.stream,
      completeThrough: syncState.completeThrough,
    })
    .from(syncState)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, syncState.workspaceId),
        eq(connections.id, syncState.connectionId),
      ),
    )
    .where(
      and(
        inArray(syncState.connectionId, [...ids]),
        eq(connections.enabled, true),
        isNotNull(syncState.completeThrough),
        or(
          ...feeding.map((m) =>
            and(eq(connections.provider, m.provider), eq(syncState.stream, m.stream)),
          ),
        ),
      ),
    )
    .orderBy(syncState.completeThrough, syncState.connectionId, syncState.stream);
  return rows.flatMap((r) =>
    r.completeThrough === null ? [] : [{ ...r, completeThrough: r.completeThrough }],
  );
}

function valueFor(
  key: string,
  period: { from: string; to: string },
  daily: Map<string, Map<string, DayValue>>,
  unbound: Set<string>,
): string | null {
  const metric = metricOf(key);
  const byDay = new Map<string, Record<string, string>>();
  for (const input of inputsOf(metric)) {
    if (unbound.has(input)) return null;
    for (const [day, value] of daily.get(input) ?? []) {
      if (day < period.from || day > period.to) continue;
      // A partly converted sum is never returned (ADR 0009).
      if (value === "no_fx") return null;
      byDay.set(day, { ...byDay.get(day), [input]: value.toFixed() });
    }
  }
  const days: DailyValues[] = [...byDay].map(([date, values]) => ({ date, values }));
  const value = aggregate(metric, days);
  return value === null ? null : new D(value).toFixed();
}

function metricOf(key: string) {
  const metric = getMetric(key);
  if (!metric) throw new QueryError(`unknown metric ${key}`);
  return metric;
}

function checkQuery(query: MetricQuery): void {
  if (query.metrics.length === 0) throw new QueryError("ask for at least one metric");
  for (const key of query.metrics) {
    if (!getMetric(key)) throw new QueryError(`unknown metric ${key}`);
  }
  for (const day of [query.from, query.to]) {
    if (!isDay(day)) throw new QueryError(`${day} is not a date (YYYY-MM-DD)`);
  }
  if (query.from > query.to) throw new QueryError("from is after to");
  if (daysBetween(query.from, query.to) + 1 > MAX_QUERY_DAYS) {
    throw new QueryError(`a query covers at most ${MAX_QUERY_DAYS} days`);
  }
  if (!(GRANULARITIES as readonly string[]).includes(query.granularity)) {
    throw new QueryError(`unknown granularity ${query.granularity}`);
  }
  const scope = query.revenueScope;
  if (scope !== undefined && !(REVENUE_SCOPES as readonly string[]).includes(scope)) {
    throw new QueryError(`unknown revenue scope ${scope}`);
  }
  const basis = query.revenueBasis;
  if (basis !== undefined && !(REVENUE_BASES as readonly string[]).includes(basis)) {
    throw new QueryError(`unknown revenue basis ${basis}`);
  }
  // Attributed revenue is the ad platform's own value: it has no gross or net to choose.
  if (basis !== undefined && scope === "attributed") {
    throw new QueryError("revenue basis applies to whole-store revenue only");
  }
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  for (const p of query.periods ?? []) {
    if (!isDay(p.from) || !isDay(p.to) || p.from > p.to || p.from < query.from || p.to > query.to) {
      throw new QueryError(`period ${p.from}..${p.to} is not inside ${query.from}..${query.to}`);
    }
  }
}

interface BindingRow extends Record<string, unknown> {
  day: string;
  currency: string | null;
  connection_id: string;
  source_tz: string | null;
  value: string;
}

async function readBinding(
  tx: ScopedTx,
  b: Binding,
  ids: string[],
  from: string,
  to: string,
): Promise<BindingRow[]> {
  // Every row of the table counts toward which days were reported; only filtered rows count
  // toward the value, so a reported day with no matching rows is 0.
  const only = b.connectionIds;
  const reading = only ? ids.filter((id) => only.includes(id)) : ids;
  if (reading.length === 0) return [];
  const where = and(inArray(b.connectionId, reading), between(b.date, from, to));
  const value = b.filter
    ? sql`coalesce(sum(${b.measure}) filter (where ${b.filter}), 0)`
    : sql`sum(${b.measure})`;
  const result = await tx.execute<BindingRow>(sql`
    select ${b.date}::text as day,
           ${b.currency ?? sql`null`}::text as currency,
           ${b.connectionId}::text as connection_id,
           ${b.sourceTz ?? sql`null`}::text as source_tz,
           (${value})::text as value
      from ${b.table}
     where ${where}
     group by 1, 2, 3, 4`);
  return result.rows;
}

/** Rates on each day into the brand's currency: direct, inverse, or across a shared base. */
export async function fxTable(
  tx: ScopedTx,
  sums: Map<string, Map<string, Map<string, Decimal>>>,
  target: string,
  from: string,
  to: string,
) {
  const currencies = new Set<string>();
  for (const days of sums.values()) {
    for (const byCurrency of days.values()) {
      for (const c of byCurrency.keys()) if (c !== target) currencies.add(c);
    }
  }
  const table = new Map<string, Map<string, Decimal>>(); // day -> "BASE/QUOTE" -> rate
  if (currencies.size > 0) {
    const wanted = [...currencies, target];
    const rows = await tx
      .select({
        day: sql<string>`${fxRates.date}::text`,
        base: fxRates.base,
        quote: fxRates.quote,
        rate: sql<string>`${fxRates.rate}::text`,
      })
      .from(fxRates)
      .where(
        and(
          between(fxRates.date, from, to),
          or(inArray(fxRates.base, wanted), inArray(fxRates.quote, wanted)),
        ),
      );
    for (const r of rows) {
      const day = table.get(r.day) ?? new Map<string, Decimal>();
      table.set(r.day, day);
      day.set(`${r.base}/${r.quote}`, new D(r.rate));
    }
  }
  return {
    convert(day: string, currency: string): Decimal | null {
      if (currency === target) return new D(1);
      const rates = table.get(day);
      if (!rates) return null;
      const direct = rates.get(`${currency}/${target}`);
      if (direct) return direct;
      const inverse = rates.get(`${target}/${currency}`);
      if (inverse && !inverse.isZero()) return new D(1).div(inverse);
      // Through a third currency X, quoted either way round.
      for (const [pair, rate] of rates) {
        const [base, quote] = pair.split("/");
        if (quote === target) {
          const xToCurrency = rates.get(`${base}/${currency}`);
          if (xToCurrency) return rate.div(xToCurrency); // X/target over X/currency
        } else if (base === target && quote !== undefined) {
          const currencyToX = rates.get(`${currency}/${quote}`);
          if (currencyToX) return currencyToX.div(rate); // currency/X over target/X
        }
      }
      return null;
    },
  };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The calendar day it is now in a time zone. */
export function dayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

export const addDays = (day: string, n: number) => toDay(toMs(day) + n * DAY_MS);

const isDay = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS);

/** The periods from..to splits into. Weeks start Monday; the first and last may be partial. */
export function periods(
  from: string,
  to: string,
  granularity: Granularity,
): { from: string; to: string }[] {
  if (granularity === "total") return [{ from, to }];
  const out: { from: string; to: string }[] = [];
  let start = toMs(from);
  const end = toMs(to);
  while (start <= end) {
    const date = new Date(start);
    let next: number;
    if (granularity === "day") next = start + DAY_MS;
    else if (granularity === "week")
      next = start + ((8 - (date.getUTCDay() || 7)) % 7 || 7) * DAY_MS;
    else next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    out.push({ from: toDay(start), to: toDay(Math.min(next - DAY_MS, end)) });
    start = next;
  }
  return out;
}
