/**
 * Reads catalog metrics for one brand from `wh` (ADR 0009): picks the brand's connections that
 * are in reports, sums each bound input per day, converts amounts to the brand's currency on
 * each day's rate, then aggregates per period with the catalog's rules (rates as ratios of sums).
 * Runs inside withWorkspace, so RLS keeps it to one workspace.
 */
import {
  adCampaigns,
  adReach,
  adSearchShareDaily,
  brands,
  connections,
  fxRates,
  getLeadActions,
  getPurchaseActions,
  listBrandFields,
  listBrandLookups,
  listEntriesOf,
  pickedDaily,
  socialReach,
  syncState,
  type ScopedTx,
  type SocialReachPeriod,
} from "@backcast/db";
import { mappings } from "@backcast/warehouse";
import {
  BUILT_IN_DIMENSIONS,
  customReads,
  isPickedDimensionKey,
  providerKeyPart,
  keptFrom,
  MAX_QUERY_DAYS,
  MAX_QUERY_ROWS,
  PICKED_FIELDS_STREAM,
  retentionSettings,
  type ColumnDimension,
} from "@backcast/core";
import type { FieldMatch, FieldTest } from "@backcast/core/fields";
import Decimal from "decimal.js";
import { and, between, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { aggregate, rateParts, type DailyValues, type RatioParts } from "./aggregate.ts";
import {
  AD_PROVIDERS,
  bindingCarrying,
  bindingFor,
  carries,
  columnOf as bindingColumn,
  isColumnKey,
  leadBindingsFor,
  leadsUnboundFor,
  resolveInput,
  type Binding,
  type StoredPeriod,
} from "./bindings.ts";
import {
  fallbackReadsOf,
  fieldNeeds,
  fieldReadsOf,
  fieldValues,
  type Campaign,
  type FieldRules,
  type FieldSet,
} from "./fields.ts";
import {
  EFFORT_DIMENSION,
  scopeBinding,
  scopeConnections,
  type EffortScope,
} from "./effort-scope.ts";
import { compileLookup, isOfSource, lookupSourcesOf } from "./lookups.ts";
import { pickedDimensionReads, pickedMetricReads, withPickedRecuts } from "./picked.ts";
import {
  coveredPeriod,
  isPeriodInput,
  isSocialPeriodInput,
  readPeriodValues,
  readSocialPeriodValues,
  type ReachPeriod,
} from "./period.ts";
import {
  baseInput,
  inputsOf,
  isCustomMetricKey,
  isPickedMetricKey,
  isRate,
  metricDefinition,
  PAIRED,
  type MetricDefinition,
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
  /**
   * Only these of the brand's connections in reports: one source's (ADR 0042). Absent: all of
   * them. Empty: none, so every value is no data.
   */
  connectionIds?: readonly string[];
  /**
   * Only the rows of these efforts' linked campaigns, sends and flows (ADR 0011), on their
   * connections in reports. Internal: targets on efforts read through it, and the query API has no
   * effort filter. An input whose rows aren't any one campaign's, send's or flow's (a store's
   * orders, a site's sessions) answers null, with `not_by_dimension` naming `effort`.
   */
  effort?: EffortScope;
  /** The current time, for tests. Default: now. */
  now?: Date;
  /**
   * The ISO 4217 code amounts are answered in, instead of the brand's own (ADR 0062): each amount
   * is converted from the currency it's stored in, at its own day's rate. Not on the wire.
   */
  currency?: string;
  /** Also answer each rate's numerator and denominator (`PeriodRow.ratios`, ADR 0062). */
  parts?: boolean;
  /** How many months report data is kept (ADR 0025), for tests. Default: the install's setting. */
  whRetentionMonths?: number | null;
  /** The most rows a source's own breakdown may answer, for tests. Default: MAX_QUERY_ROWS. */
  maxRows?: number;
  /**
   * The rows to answer, in order, inside `from`..`to`, instead of splitting by `granularity`. A
   * comparison uses this to answer the main query's own periods, shifted, so its rows line up.
   */
  periods?: readonly { from: string; to: string }[];
  /**
   * Split each period by `platform`, `campaign_name` (ADR 0019) or one of the brand's enabled
   * custom dimensions (ADR 0014).
   */
  groupBy?: string;
  /**
   * Count only rows whose dimension has one of these values (null: no value). A list must all
   * match, each on its own dimension.
   */
  filter?: DimensionFilter | readonly DimensionFilter[];
  /**
   * With `groupBy`: groups to answer even where the range has no rows for them, so a comparison
   * lists the same groups on both sides.
   */
  groups?: readonly (string | null)[];
  /**
   * Internal, for filtered custom metrics (ADR 0044, Decision 9): count only rows where each of
   * these holds, every one evaluated per row as a custom dimension's rule is (ADR 0043), with the
   * same operators. A row whose source lacks what a condition reads doesn't meet it. Not on the wire.
   */
  where?: readonly RowCondition[];
}

/** Conditions a row must meet: all of them, or any, as a field's rule combines its own. */
export interface RowCondition {
  match: FieldMatch;
  when: readonly FieldTest[];
}

/**
 * The key a `where` condition is placed by, as a custom dimension's would be. `$` never starts a
 * field's key, so it can't name one of the brand's.
 */
export const WHERE_KEY = "$where";

export interface DimensionFilter {
  dimension: string;
  values: readonly (string | null)[];
}

export type QueryWarning =
  /** A requested metric reads an input that has no binding yet. */
  | { code: "unbound_metric"; metric: string; input: string; reason: string }
  /**
   * An attributed value adds up purchases from more than one ad platform, and each platform credits
   * itself, so one purchase two platforms claim counts twice (ADR 0009). Read it by provider.
   */
  | { code: "attribution_overlap"; metric: string; providers: string[] }
  /** A requested metric reads an input whose source lacks a dimension the query uses. */
  | {
      code: "not_by_dimension";
      metric: string;
      input: string;
      dimension: string;
      /** The platform left out, where the input's other platforms split (ADR 0035). */
      platform?: string;
      /** The rows left out, by a dimension's value, where the rest split (ADR 0047). */
      left_out?: { dimension: string; value: string };
    }
  /**
   * The metric can't be added up across the result's periods: it counts distinct people, stored
   * per whole day, ISO week and month (ADR 0033), or it reads a measure stored only at the
   * platform's own period (reach, ADR 0035), when `periods` names those stored. A row that
   * covers other than one stored period (or, for reach, more than one account, campaign or
   * platform) has no value.
   */
  | {
      code: "not_by_period";
      metric: string;
      input: string;
      periods?: (ReachPeriod | SocialReachPeriod)[];
    }
  /**
   * Grouped by a picked dimension whose values overlap for the input (ADR 0044, Decision 5): one
   * person or session counted under several values. Each value is right; they have no total.
   */
  | { code: "overlapping_values"; metric: string; input: string; dimension: string }
  /**
   * A connection of a picked dimension's source that didn't pick it (ADR 0044): it has no rows by
   * the dimension, so its part is in no group.
   */
  | {
      code: "picked_dimension_missing_connection";
      dimension: string;
      connection: { id: string; name: string };
    }
  /** The same for one metric only: people, which a combination it picked can't answer by it. */
  | {
      code: "picked_dimension_missing_connection";
      dimension: string;
      connection: { id: string; name: string };
      metric: string;
    }
  /**
   * An approximate metric (Google's search impression share, ADR 0035) read a day Google reported
   * only a bound for: a share under 10%, or one lost over 90%. Its value is a bound, not a value.
   */
  | { code: "approximate_bound"; metric: string }
  /**
   * The metric adds up a count these platforms round (YouTube's subscriber count, rounded down to
   * three significant figures, ADR 0022): its value is approximate.
   */
  | { code: "rounded_count"; metric: string; providers: string[] }
  | { code: "missing_fx_rate"; currency: string; date: string }
  /**
   * The metric reads a level on the day before each period (churn's active subscriptions, ADR
   * 0048), and no snapshot was taken on `date`, the first such day: those periods have no value.
   */
  | { code: "no_snapshot"; metric: string; input: string; date: string }
  /**
   * A custom metric adds a source's own revenue to the store's for the same orders (Recharge's
   * subscription revenue to Shopify's, ADR 0048), so that money counts twice.
   */
  | { code: "same_orders_overlap"; metric: string; providers: string[] }
  /** A stream feeding the answer has synced only through `completeThrough`: rows stop there. */
  | { code: "sync_behind"; connectionId: string; stream: string; completeThrough: string }
  /**
   * The range starts before the first day the install's data retention setting keeps (ADR 0025):
   * days before `removedBefore` were removed, not missing.
   */
  | { code: "data_retention"; months: number; removedBefore: string }
  /**
   * A custom metric adds up rows from more than one connection (ADR 0015). A sheet doesn't say
   * what its numbers are in, so two sheets' currencies or units may differ.
   */
  | {
      code: "custom_metric_mixed_sources";
      metric: string;
      connections: { id: string; name: string }[];
    };

export interface PeriodRow {
  from: string;
  to: string;
  /** With `groupBy`: the group this row is for. Null is "(not set)". */
  dimensions?: Record<string, string | null>;
  /** Exact decimal strings; null where there is no data or a rate's denominator is zero. */
  values: Record<string, string | null>;
  /** For efforts across platforms (ADR 0042): each bare key's part per source in this row. */
  parts?: Record<string, Record<string, string | null>>;
  /** With the query's `parts`: what each ratio divides, by key (ADR 0062). */
  ratios?: Record<string, RatioParts>;
}

export interface MetricResult {
  /**
   * Periods from `from` through `completeThrough`. The first and last may be partial weeks or
   * months; each says its own range.
   */
  rows: PeriodRow[];
  /** The periods answered, in order. With `groupBy`, each has a row per group. */
  periods: { from: string; to: string }[];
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
  /**
   * The values that are null because an amount in them had no FX rate (`missing_fx_rate`), not
   * for want of data, by `cellKey`. What reads one is null too.
   */
  unconverted?: ReadonlySet<string>;
  /** The lookups the query grouped or filtered by, directly or through a field (ADR 0043). */
  lookups?: LookupRead[];
  /** The picked dimensions the query used and the pick each connection read them from (ADR 0044). */
  pickedDimensions?: PickedDimensionUse[];
}

/** A picked dimension a query used, and the pick one connection read it from (ADR 0044). */
export interface PickedDimensionUse {
  dimension: string;
  connectionId: string;
  pickKey: string;
}

/** A lookup a query used, as `meta.lookups` describes it (ADR 0043, Decision 8). */
export interface LookupRead {
  key: string;
  label: string;
  source: string;
  dimension: string;
  fallback: "raw" | "fixed" | "none";
  entries: number;
  updatedAt: Date;
  /** Raw values in this answer with no entry, sorted, up to MAX_UNNAMED. */
  unnamed: string[];
}

/** The most unnamed values `meta.lookups` lists for one lookup. */
export const MAX_UNNAMED = 100;

/** One value of a result: its period, its group and its metric. */
export function cellKey(
  row: { from: string; to: string; dimensions?: Record<string, string | null> | undefined },
  metric: string,
): string {
  return JSON.stringify([row.from, row.to, row.dimensions ?? null, metric]);
}

/** A query that can't be answered as asked: `not_found` when its brand isn't there. */
export class QueryError extends Error {
  override name = "QueryError";
  constructor(
    message: string,
    readonly reason: "invalid" | "not_found" | "source_required" = "invalid",
    /** With `source_required` (ADR 0042): the sourced keys the brand has, by bare key asked for. */
    readonly sources?: Record<string, string[]>,
  ) {
    super(message);
  }
}

/** Marks a value with an amount that had no FX rate. */
const NO_FX = "no_fx";
/** A day's summed value, or a marker that some amount on it had no FX rate. */
type DayValue = Decimal | typeof NO_FX;

export async function queryMetrics(tx: ScopedTx, query: MetricQuery): Promise<MetricResult> {
  const scope = query.revenueScope ?? "whole_store";
  checkQuery(query);
  const [brand] = await tx
    .select({
      tz: brands.reportingTimeZone,
      currency: brands.reportingCurrency,
      leadEvents: brands.leadEvents,
      leadCallRule: brands.leadCallRule,
      leadForms: brands.leadForms,
    })
    .from(brands)
    .where(eq(brands.id, query.brandId));
  if (!brand) throw new QueryError(`brand ${query.brandId} not found`, "not_found");
  const zone = brand.tz;
  const answerCurrency = query.currency ?? brand.currency;
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider, name: connections.name })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, query.brandId),
        eq(connections.inReports, true),
        query.connectionIds ? inArray(connections.id, [...query.connectionIds]) : undefined,
        query.effort ? inArray(connections.id, scopeConnections(query.effort)) : undefined,
      ),
    );
  const ids = accounts.map((r) => r.id);
  // Only an attributed query reads them, and only actions on connections in reports count: with
  // none of those, attributed values have no source rather than reading 0.
  const purchaseActions =
    scope === "attributed"
      ? (await getPurchaseActions(tx, query.brandId)).filter((p) => ids.includes(p.connectionId))
      : [];

  const warnings: QueryWarning[] = [];
  const removed = retentionWarning(query.from, query.whRetentionMonths, query.now);
  if (removed) warnings.push(removed);
  const inputs = new Set(query.metrics.flatMap((key) => inputsOf(metricOf(key))));
  // Google's ad leads are the brand's chosen actions (ADR 0032), on connections in reports.
  const leadActions = [...inputs].some((i) => i.split(PAIRED).includes("ad_leads"))
    ? (await getLeadActions(tx, query.brandId)).filter((p) => ids.includes(p.connectionId))
    : [];
  // Picked fields (ADR 0044): what the connections read picked, each by its own pick.
  const pickedMetrics = [...inputs].some((i) => isPickedMetricKey(baseInput(i)))
    ? await pickedMetricReads(tx, ids)
    : undefined;
  // A picked metric counting people is read at its stored period, as GA4's users are (ADR 0033).
  const definitionOf = (key: string) => {
    const metric = metricOf(key);
    return !isRate(metric) && pickedMetrics?.get(key)?.aggregation === "distinct"
      ? { ...metric, additive: false, byPeriod: true }
      : metric;
  };
  const unbound = new Set<string>();
  const bound = new Map<string, readonly Binding[]>();
  for (const input of inputs) {
    if (isPeriodInput(input)) continue; // read below, at its own period
    const choices = {
      leadEvents: brand.leadEvents,
      leadCallRule: brand.leadCallRule,
      leadForms: brand.leadForms,
      purchaseActions,
      leadActions,
      ...(pickedMetrics ? { pickedMetrics } : {}),
    };
    let resolved = resolveInput(input, scope, query.revenueBasis ?? "net", choices);
    // Leads read from one source's connections (`leads@callrail`) with nothing chosen there say
    // so (ADR 0049), even when the other source has leads chosen.
    if (input === "leads" && query.connectionIds) {
      const providers = new Set(accounts.map((a) => a.provider));
      const reason = leadsUnboundFor(providers, choices);
      if (reason !== null) resolved = { unbound: reason };
      else if ("bindings" in resolved) {
        resolved = { bindings: leadBindingsFor(resolved.bindings, providers) };
      }
    }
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
  // An effort's scope (ADR 0011): each binding that reads one of its connections counts only its
  // linked objects' rows. An input with rows that aren't any object's can't be cut to it.
  const notByEffort = (input: string) => {
    unbound.add(input);
    for (const metric of query.metrics) {
      if (inputsOf(metricOf(metric)).includes(input)) {
        warnings.push({ code: "not_by_dimension", metric, input, dimension: EFFORT_DIMENSION });
      }
    }
  };
  const effort = query.effort;
  if (effort) {
    for (const [input, bindings] of bound) {
      const reads = (b: Binding) =>
        accounts.some(
          (a) =>
            (b.connectionIds?.includes(a.id) ?? true) &&
            (b.providers?.includes(a.provider) ?? true),
        );
      const cut = bindings.map((b) => (reads(b) ? scopeBinding(b, effort) : b));
      if (cut.every((b) => b !== null)) {
        bound.set(input, cut as Binding[]);
        continue;
      }
      bound.delete(input);
      notByEffort(input);
    }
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
  // A dimension splits or filters only inputs whose every binding has it, or a re-cut that does:
  // a campaign or custom one needs a campaign (ADR 0014), a `web.` or `search.` one its column
  // (ADR 0032). The others answer null rather than an unsplit total. Every row has a platform.
  // A source's picked dimension (ADR 0044) is read from its pick's rows, a re-cut of the inputs
  // the pick landed, on the connections that picked it.
  // A custom dimension's rule, a lookup or a `where` condition reading one (ADR 0044, item 45)
  // reads it the same way: what the fields need.
  const split = await campaignSplit(tx, query, accounts);
  const pickedDimensions = [
    ...new Set([
      query.groupBy,
      ...filtersOf(query.filter).map((f) => f.dimension),
      ...(split?.needs ?? []),
    ]),
  ].filter((d): d is string => d !== undefined && isPickedDimensionKey(d));
  // What `meta.picked_dimensions` describes: each picked dimension and the pick each connection
  // read it from.
  const pickedUses: PickedDimensionUse[] = [];
  if (pickedDimensions.length > 0) {
    const picks = await pickedDimensionReads(tx, ids, pickedDimensions);
    for (const dimension of pickedDimensions) {
      for (const p of picks) {
        pickedUses.push({ dimension, connectionId: p.connectionId, pickKey: p.pickKey });
      }
    }
    // A connection of the dimension's source that didn't pick it has no rows by it: never left
    // out in silence.
    const [dimension] = pickedDimensions as [string];
    const picking = new Set(picks.map((p) => p.connectionId));
    for (const a of accounts) {
      if (picking.has(a.id) || !dimension.startsWith(`${providerKeyPart(a.provider)}.`)) continue;
      warnings.push({
        code: "picked_dimension_missing_connection",
        dimension,
        connection: { id: a.id, name: a.name },
      });
    }
    const readsProvider = (b: Binding, provider: string) =>
      b.providers
        ? b.providers.includes(provider)
        : mappings.tableFeeds.some((m) => m.table === b.table && m.provider === provider);
    for (const [input, bindings] of bound) {
      const picked = isPickedMetricKey(input) ? pickedMetrics?.get(input) : undefined;
      if (isPickedMetricKey(input) && !picked) continue;
      bound.set(input, withPickedRecuts(input, bindings, picks, picked, readsProvider));
      // People can't be read from a combination wider than the query: name each one left out.
      if (!bindings.some((b) => b.period)) continue;
      for (const p of picks.filter((x) => x.wider)) {
        for (const metric of query.metrics) {
          if (!inputsOf(metricOf(metric)).includes(input)) continue;
          const name = accounts.find((a) => a.id === p.connectionId)?.name ?? "";
          warnings.push({
            code: "picked_dimension_missing_connection",
            dimension,
            connection: { id: p.connectionId, name },
            metric,
          });
        }
      }
    }
  }
  const dimensions = split?.dimensions ?? [];
  // A custom dimension needs what it reads (ADR 0043): a campaign, or the columns it reads.
  const needs = split?.needs ?? [];
  const needsOf = (d: string) => split?.needsOf(d) ?? [d];
  // A field applies to every source (ADR 0043, settled at build): a row
  // whose source lacks a read falls through its rules. Built-in dimensions must still be carried.
  const soft = split?.soft ?? null;
  const leftOut = new Set<string>();
  // A lookup applies to its own source only (ADR 0043, Decision 1): an input no connection of it
  // reads answers null, and other platforms' rows are left out, each named. Stored-period inputs
  // (reach, ADR 0035) the same way, read from the table that stores them.
  if (split?.scope) {
    const { applies, dimension } = split.scope;
    const lastDay = addDays(dayIn(zone, query.now ?? new Date()), -1);
    const through = query.to < lastDay ? query.to : lastDay;
    type Read = Pick<Binding, "table" | "connectionId" | "date"> & {
      rows?: Binding["rows"];
      providers?: Binding["providers"];
      connectionIds?: readonly string[] | undefined;
      /** A stored period's first day can fall before `from`: a month or a week back. */
      lookBack?: number;
    };
    const REACH: Read = {
      table: adReach,
      connectionId: adReach.connectionId,
      date: adReach.date,
      lookBack: 31,
    };
    // Organic reach is dated on its period's last day, so no look back.
    const SOCIAL_REACH: Read = {
      table: socialReach,
      connectionId: socialReach.connectionId,
      date: socialReach.date,
    };
    const reads = (b: Read, a: { id: string; provider: string }) =>
      (!b.providers || b.providers.includes(a.provider)) &&
      (!b.connectionIds || b.connectionIds.includes(a.id));
    const scoped: [string, readonly Read[]][] = [
      ...bound,
      ...[...inputs]
        .filter((i) => isPeriodInput(i))
        .map((i) => [i, [isSocialPeriodInput(i) ? SOCIAL_REACH : REACH]] as [string, Read[]]),
    ];
    for (const [input, bindings] of scoped) {
      if (!accounts.some((a) => applies(a) && bindings.some((b) => reads(b, a)))) {
        bound.delete(input);
        unbound.add(input);
        for (const metric of query.metrics) {
          if (inputsOf(metricOf(metric)).includes(input)) {
            warnings.push({ code: "not_by_dimension", metric, input, dimension });
          }
        }
        continue;
      }
      const named = new Set<string>();
      for (const b of bindings) {
        const others = accounts.filter((a) => !applies(a) && reads(b, a));
        if (others.length === 0 || through < query.from) continue;
        const withRows = await tx
          .selectDistinct({ id: sql<string>`${b.connectionId}::text` })
          .from(b.table)
          .where(
            and(
              inArray(
                b.connectionId,
                others.map((a) => a.id),
              ),
              daysBetweenOf(b.date, addDays(query.from, -(b.lookBack ?? 0)), through),
              b.rows,
            ),
          );
        const reporting = new Set(withRows.map((r) => r.id));
        for (const a of others) if (reporting.has(a.id)) named.add(a.provider);
      }
      for (const platform of [...named].sort()) {
        leftOut.add(`${input}\u0000${platform}`);
        for (const metric of query.metrics) {
          if (inputsOf(metricOf(metric)).includes(input)) {
            warnings.push({ code: "not_by_dimension", metric, input, dimension, platform });
          }
        }
      }
    }
  }
  if (dimensions.length > 0) {
    for (const [input, bindings] of bound) {
      // The field a source can't be grouped by: it carries none of the field's reads, and its
      // fallback reads what it lacks.
      const unsplitBy = new Map<number, string>();
      const read = bindings.map((b, i) => {
        if (!soft) return bindingFor(b, needs);
        const x = bindingCarrying(b, soft.strict, soft.reads);
        if (!x) return null;
        const lacking = soft.custom.find((k) => {
          const reads = soft.readsOf(k);
          return (
            reads.length > 0 &&
            !reads.some((d) => carries(x, d)) &&
            soft.fallbackReadsOf(k).some((d) => !carries(x, d))
          );
        });
        if (lacking === undefined) return x;
        unsplitBy.set(i, lacking);
        return null;
      });
      // Distinct people in two groups can be the same person: a filter keeping more than one
      // group's users can't add them up (ADR 0033), and nor can a field naming two raw values
      // alike (ADR 0043).
      const counted = bindings.some((b) => b.period || b.distinct);
      // Nor can values of a picked dimension that overlap for this measure (ADR 0044, Decision 5).
      const overlapping = read.some((b) => b?.overlaps);
      const merged =
        (bindings.some((b) => b.period) || overlapping
          ? filtersOf(query.filter).find(
              (f) =>
                f.dimension !== "platform" && f.dimension !== query.groupBy && f.values.length > 1,
            )
          : undefined) ??
        (counted && split?.regrouping[0] !== undefined
          ? { dimension: split.regrouping[0] }
          : undefined);
      if (merged) read.fill(null);
      // A binding of named platforms that can't split leaves them out, as a re-cut that doesn't
      // cover them does (ADR 0035), when another binding of the input splits: Google's
      // conversions by keyword, without Meta's purchases.
      const splits =
        read.some((b) => b !== null) &&
        read.every((b, i) => b !== null || bindings[i]?.providers !== undefined);
      if (splits) {
        const covered: Binding[] = [];
        for (const [i, b] of read.entries()) {
          covered.push(...(await coveredBy(b, bindings[i] as Binding, input)));
          if (b !== null) await leftOutRows(b, bindings[i] as Binding, input);
        }
        bound.set(input, covered);
        // Each value is right, but they have no total: say so, so no total row adds them.
        // Through a field or lookup reading it, too.
        const by = dimensions.find((d) => isPickedDimensionKey(d)) ?? pickedDimensions[0];
        if (overlapping && by !== undefined) {
          for (const metric of query.metrics) {
            if (inputsOf(metricOf(metric)).includes(input)) {
              warnings.push({ code: "overlapping_values", metric, input, dimension: by });
            }
          }
        }
        continue;
      }
      // Named: the first dimension the input lacks on its own, or, when it has each but not
      // together (Search Console's query and device), the first the query uses.
      const at = read.findIndex((b) => b === null);
      const lacking = bindings[at];
      const dimension =
        merged?.dimension ??
        unsplitBy.get(at) ??
        dimensions.find(
          (d) =>
            (!soft || soft.strict.includes(d)) &&
            lacking &&
            bindingFor(lacking, needsOf(d)) === null,
        ) ??
        dimensions[0] ??
        "";
      bound.delete(input);
      unbound.add(input);
      for (const metric of query.metrics) {
        if (inputsOf(metricOf(metric)).includes(input)) {
          warnings.push({ code: "not_by_dimension", metric, input, dimension });
        }
      }
    }
  }
  /**
   * A re-cut with rows of its totals it has no place for (`leavesOut`) warns when any are in
   * range on the connections it reads, unless a filter already keeps them out.
   */
  async function leftOutRows(b: Binding, totals: Binding, input: string): Promise<void> {
    const out = b.leavesOut;
    if (!out || b === totals) return;
    const kept = filtersOf(query.filter).find((f) => f.dimension === out.dimension);
    if (kept && !kept.values.includes(out.value)) return;
    const ids = accounts
      .filter(
        (a) => (totals.connectionIds?.includes(a.id) ?? true) && (split?.source(a.id).kept ?? true),
      )
      .map((a) => a.id);
    if (ids.length === 0) return;
    const [found] = await tx
      .select({ one: sql<number>`1` })
      .from(totals.table)
      .where(
        and(
          inArray(totals.connectionId, ids),
          daysBetweenOf(totals.date, query.from, query.to),
          out.rows,
        ),
      )
      .limit(1);
    if (!found) return;
    const dimension = dimensions.find((d) => !carries(totals, d)) ?? dimensions[0] ?? "";
    for (const metric of query.metrics) {
      if (inputsOf(metricOf(metric)).includes(input)) {
        warnings.push({
          code: "not_by_dimension",
          metric,
          input,
          dimension,
          left_out: { dimension: out.dimension, value: out.value },
        });
      }
    }
  }
  /**
   * A re-cut that names its platforms reads only their connections; each other platform with
   * rows of the input's totals in range is left out of the input, with a warning naming it (ADR
   * 0035). A platform that never reports the input (Meta's search share) isn't named. With no
   * re-cut (null), the binding's platforms are all left out; only those it reads are ever named,
   * since the input's other bindings read the rest.
   */
  async function coveredBy(b: Binding | null, totals: Binding, input: string): Promise<Binding[]> {
    // Only a re-cut: a binding read whole names its platforms to pick its own (ADR 0032).
    if (b !== null && (!b.providers || b === totals)) return [b];
    // A re-cut may cover a dimension on fewer platforms than it has (LinkedIn's ads have no group).
    const providers =
      b === null
        ? []
        : [...needs, ...(soft?.reads ?? [])].reduce<readonly string[]>((ps, d) => {
            const own = b.dimensionProviders?.[d as ColumnDimension];
            return own ? ps.filter((p) => own.includes(p)) : ps;
          }, b.providers ?? []);
    const dimension =
      dimensions.find((d) => needsOf(d).some((n) => n.startsWith("ad."))) ?? dimensions[0] ?? "";
    // The platforms that can be left out: the ad platforms, unless the re-cut is another kind's
    // (organic social's traffic sources are YouTube's alone), when every other platform can.
    const named = b?.providers?.some((p) => !AD_PROVIDERS.includes(p)) ? null : AD_PROVIDERS;
    const lastDay = addDays(dayIn(zone, query.now ?? new Date()), -1);
    const through = query.to < lastDay ? query.to : lastDay;
    const others = accounts.filter(
      (a) =>
        (named?.includes(a.provider) ?? true) &&
        !providers.includes(a.provider) &&
        (totals.providers?.includes(a.provider) ?? true) &&
        (totals.connectionIds?.includes(a.id) ?? true) &&
        (split?.source(a.id).kept ?? true),
    );
    const kept = accounts.filter((a) => providers.includes(a.provider)).map((a) => a.id);
    const recut = (x: Binding): Binding => ({
      ...x,
      connectionIds: x.connectionIds ? x.connectionIds.filter((id) => kept.includes(id)) : kept,
    });
    // Picked only for a field's reads (ADR 0043): the other platforms aren't left out, but read
    // from the totals, where their rows lack the reads and fall to the field's fallback.
    if (b !== null && soft && soft.strict.every((d) => carries(totals, d))) {
      const rest = others.map((a) => a.id);
      return [recut(b), ...(rest.length > 0 ? [{ ...totals, connectionIds: rest }] : [])];
    }
    const withRows =
      others.length === 0
        ? []
        : await tx
            .selectDistinct({ id: sql<string>`${totals.connectionId}::text` })
            .from(totals.table)
            .where(
              and(
                inArray(
                  totals.connectionId,
                  others.map((a) => a.id),
                ),
                daysBetweenOf(totals.date, query.from, through),
                totals.rows,
              ),
            );
    const reporting = new Set(withRows.map((r) => r.id));
    const left = [
      ...new Set(others.filter((a) => reporting.has(a.id)).map((a) => a.provider)),
    ].sort();
    for (const platform of left) {
      // An action and the totals marking its days (ADR 0032) leave out the same platform: once.
      const key = `${input}\u0000${platform}`;
      if (leftOut.has(key)) continue;
      leftOut.add(key);
      for (const metric of query.metrics) {
        if (inputsOf(metricOf(metric)).includes(input)) {
          warnings.push({ code: "not_by_dimension", metric, input, dimension, platform });
        }
      }
    }
    return b === null ? [] : [recut(b)];
  }
  // What rows are read with: each column a dimension or a field's reads name (a row carries only
  // its own binding's), and the campaign when one needs it.
  const reading = soft ? [...soft.strict, ...soft.reads] : needs;
  const columns = [...new Set(reading.filter((d) => isColumnKey(d)))];
  const perCampaign = reading.some((d) => !isColumnKey(d));
  // Period measures are stored per campaign and account: no source's own breakdown splits them.
  // A field over one only finds the campaign there, so it groups them like any other source.
  const periodInputs = [...inputs].filter((input) => {
    if (!isPeriodInput(input) || unbound.has(input)) return false;
    // Stored per campaign, but never added across campaigns or days, so not cut to an effort.
    if (effort) {
      notByEffort(input);
      return false;
    }
    // Its rows carry a campaign only: a field carrying none of its reads there, whose fallback
    // reads a column, has nothing to group them by, as on any other source (ADR 0043).
    const lacking = soft?.custom.find((k) => {
      const reads = soft.readsOf(k);
      return (
        reads.length > 0 &&
        reads.every((d) => isColumnKey(d)) &&
        soft.fallbackReadsOf(k).some((d) => isColumnKey(d))
      );
    });
    if (lacking === undefined && (soft ? soft.strict : columns).every((d) => !isColumnKey(d))) {
      return true;
    }
    unbound.add(input);
    for (const metric of query.metrics) {
      if (inputsOf(metricOf(metric)).includes(input)) {
        const dimension =
          lacking ??
          dimensions.find(
            (d) => (!soft || soft.strict.includes(d)) && needsOf(d).some((n) => isColumnKey(n)),
          ) ??
          "";
        warnings.push({ code: "not_by_dimension", metric, input, dimension });
      }
    }
    return false;
  });

  // Complete periods only: through yesterday in the brand's zone, and no further than every
  // stream feeding the answer has synced.
  const yesterday = addDays(dayIn(brand.tz, query.now ?? new Date()), -1);
  const tables = new Set([...bound.values()].flat().map((b) => b.table));
  // A table read only on some platforms (ADR 0032) waits only for their streams.
  const onlyFor = new Map<PgTable, Set<string> | null>();
  for (const b of [...bound.values()].flat()) {
    const seen = onlyFor.get(b.table);
    if (seen === null) continue;
    onlyFor.set(b.table, b.providers ? new Set([...(seen ?? []), ...b.providers]) : null);
  }
  let to = query.to < yesterday ? query.to : yesterday;
  for (const behind of await syncedThrough(tx, ids, tables, onlyFor)) {
    if (behind.completeThrough >= to) continue;
    warnings.push({ code: "sync_behind", ...behind });
  }
  for (const w of warnings) {
    if (w.code === "sync_behind" && w.completeThrough < to) to = w.completeThrough;
  }
  const empty = {
    currency: answerCurrency,
    timeZone: brand.tz,
    completeThrough: to,
    ...(pickedUses.length > 0 ? { pickedDimensions: pickedUses } : {}),
  };
  if (to < query.from) return { ...empty, rows: [], periods: [], warnings };

  // group -> input -> day -> currency. Without a group_by, one group holds everything.
  const groups = new Map<string, Map<string, Map<string, Map<string, Decimal>>>>();
  const groupOf = (key: string) => {
    let sums = groups.get(key);
    if (!sums) {
      sums = new Map([...bound.keys()].map((input) => [input, new Map()]));
      groups.set(key, sums);
    }
    return sums;
  };
  if (!split?.groupBy) groupOf(ALL);
  else for (const g of query.groups ?? []) groupOf(groupKey(g));
  // group -> distinct input -> asked period's index -> its count (ADR 0034).
  const counted = new Map<string, Map<string, Map<number, number>>>();
  // input -> connection -> days it reported. A day counts where its connection's rows can go: a
  // platform's group, or past a platform filter, only its own platform's.
  const reported = new Map<string, Map<string, Set<string>>>();
  const currencies = new Set<string>();
  const sources = new Map<string, Set<string>>(); // custom input -> connections with rows
  const members = new Map<string, Set<string>>(); // group -> connections with rows placed in it
  const claimed = new Map<string, Set<string>>(); // group/input -> platforms claiming any of it
  // group/input/month -> the stored rows (subjects) in it, for a monthly input (ADR 0022): a cell
  // holding more than one has no value, never their sum.
  const monthRows = new Map<string, Set<string>>();
  for (const [input, bindings] of bound) {
    const seenDays = new Map<string, Set<string>>();
    reported.set(input, seenDays);
    if (ids.length === 0) continue;
    for (const binding of bindings) {
      // A level read on the day before each period (ADR 0048) reads from the day before the range;
      // a running total (ADR 0022, 0047), every day since the warehouse's first.
      const from = isOpening(input)
        ? addDays(query.from, -1)
        : isCumulative(input)
          ? CUMULATIVE_FROM
          : query.from;
      const rows = await readBinding(tx, binding, accounts, from, to, perCampaign, columns);
      // A day the stream synced with nothing to count has no row: it reads 0 (ADR 0049).
      if (binding.syncedDays) {
        for (const [connectionId, days] of await syncedDays(tx, binding, accounts, from, to)) {
          if (split && !split.source(connectionId).kept) continue;
          const seen = seenDays.get(connectionId) ?? new Set<string>();
          for (const day of days) seen.add(day);
          seenDays.set(connectionId, seen);
        }
      }
      for (const row of rows) {
        if (isCustomMetricKey(input)) {
          sources.set(input, (sources.get(input) ?? new Set<string>()).add(row.connection_id));
        }
        // A period's facts are keyed by its grain and first day, apart from the days' (ADR 0033);
        // a level's by its subject and day, so each subject's latest day is read (ADR 0022).
        const day = binding.period
          ? `${binding.period}:${row.day}`
          : isLevel(input)
            ? `${subjectKey(row)}:${row.day}`
            : row.day;
        if (!split || split.source(row.connection_id).kept) {
          const days = seenDays.get(row.connection_id) ?? new Set<string>();
          seenDays.set(row.connection_id, days.add(day));
        }
        let group = ALL;
        if (split) {
          const placed = split.place(row.connection_id, row.campaign_id ?? "", row.dims);
          if (!placed.kept) continue;
          if (split.groupBy) group = groupKey(placed.group);
        }
        if (perCampaign) {
          members.set(group, (members.get(group) ?? new Set<string>()).add(row.connection_id));
        }
        const claims = SELF_CREDITED.get(baseInput(input));
        const platform = reporting.get(row.connection_id) ?? "";
        if (claims?.has(platform) && !new D(row.value).isZero()) {
          const key = `${group}\u0000${input}`;
          claimed.set(key, (claimed.get(key) ?? new Set<string>()).add(platform));
        }
        if (isMonthly(input)) {
          const cell = `${group}\u0000${input}\u0000${day}`;
          monthRows.set(cell, (monthRows.get(cell) ?? new Set<string>()).add(subjectKey(row)));
        }
        const days = groupOf(group).get(input) ?? new Map<string, Map<string, Decimal>>();
        const byCurrency = days.get(day) ?? new Map<string, Decimal>();
        days.set(day, byCurrency);
        // A distinct input's day only says it was reported: it's counted per period below.
        if (binding.distinct) continue;
        // A count needs no conversion; an amount stored with no currency is in the brand's.
        const currency = row.currency ?? (binding.currency ? brand.currency : answerCurrency);
        currencies.add(currency);
        byCurrency.set(currency, (byCurrency.get(currency) ?? new D(0)).plus(row.value));
      }
    }
  }
  // The platforms' own conversions and leads (ADR 0032) overlap too: each platform credits
  // itself, so a total of more than one platform's claims, in any row, can count one twice.
  for (const metric of query.metrics) {
    const claiming = new Set<string>();
    for (const [key, platforms] of claimed) {
      if (!inputsOf(metricOf(metric)).includes(key.slice(key.indexOf("\u0000") + 1))) continue;
      if (platforms.size > 1) for (const p of platforms) claiming.add(p);
    }
    if (claiming.size > 1) {
      warnings.push({ code: "attribution_overlap", metric, providers: [...claiming].sort() });
    }
  }
  // A count a platform rounds (ADR 0022): say so on each metric that read one of its rows.
  for (const metric of query.metrics) {
    const rounding = new Set<string>();
    for (const input of inputsOf(metricOf(metric))) {
      const platforms = ROUNDED.get(baseInput(input));
      for (const [connectionId, days] of reported.get(input) ?? []) {
        const platform = reporting.get(connectionId) ?? "";
        if (days.size > 0 && platforms?.has(platform)) rounding.add(platform);
      }
    }
    if (rounding.size > 0) {
      warnings.push({ code: "rounded_count", metric, providers: [...rounding].sort() });
    }
  }
  const asked = query.periods
    ? query.periods
        .filter((p) => p.from <= to)
        .map((p) => ({ from: p.from, to: p.to < to ? p.to : to }))
    : periods(query.from, to, query.granularity);
  // A row answers a period measure from the stored period it covers: the current one, cut at
  // yesterday and asked for whole, with reach to date. Reach streams don't hold back `to` (they
  // run once a day and store each period to date); a stored row of a period its stream hasn't run
  // past answers nothing, with a sync_behind warning.
  const synced = periodInputs.length
    ? (await syncedThrough(tx, ids, new Set([adReach]))).flatMap((r) => {
        const period = mappings.allMappings.find(
          (m) => m.table === adReach && m.stream === r.stream && m.period,
        )?.period;
        return period === "week" || period === "month" ? [{ ...r, period }] : [];
      })
    : [];
  const adPeriodInputs = periodInputs.filter((i) => !isSocialPeriodInput(i));
  const socialPeriodInputs = periodInputs.filter((i) => isSocialPeriodInput(i));
  const placeStored = (connectionId: string, campaignId: string | null) => {
    if (!split) return { group: ALL, kept: true };
    if (campaignId === null) {
      const source = split.source(connectionId);
      return { group: split.groupBy ? groupKey(source.group ?? null) : ALL, kept: source.kept };
    }
    const placed = split.place(connectionId, campaignId, {});
    return { group: split.groupBy ? groupKey(placed.group) : ALL, kept: placed.kept };
  };
  const byPeriod = await readPeriodValues(tx, {
    connectionIds: ids,
    inputs: adPeriodInputs,
    asked,
    covered: (p) =>
      coveredPeriod(p, { yesterday, asked: query.to, granularity: query.granularity }),
    narrowed: perCampaign,
    synced,
    place: placeStored,
  });
  // Organic reach (ADR 0046): the one stored row of one account each asked row is.
  const bySocialPeriod = await readSocialPeriodValues(tx, {
    connectionIds: ids,
    inputs: socialPeriodInputs,
    asked,
    granularity: query.granularity,
    narrowed: perCampaign,
    place: placeStored,
  });
  for (const group of bySocialPeriod.groups) groupOf(group);
  for (const [group, starts] of bySocialPeriod.values) {
    const into = byPeriod.values.get(group) ?? new Map<string, Record<string, string>>();
    byPeriod.values.set(group, into);
    for (const [start, values] of starts) into.set(start, { ...into.get(start), ...values });
  }
  for (const { connectionId, stream, completeThrough } of byPeriod.behind) {
    warnings.push({ code: "sync_behind", connectionId, stream, completeThrough });
  }
  for (const group of byPeriod.groups) groupOf(group);
  if (byPeriod.refused) {
    for (const metric of query.metrics) {
      // A metric with an input that has no source at all answers null for that reason alone.
      if (inputsOf(metricOf(metric)).some((i) => unbound.has(i))) continue;
      for (const input of inputsOf(metricOf(metric)).filter((i) => adPeriodInputs.includes(i))) {
        warnings.push({ code: "not_by_period", metric, input, periods: byPeriod.stored });
      }
    }
  }
  if (bySocialPeriod.refused) {
    for (const metric of query.metrics) {
      if (inputsOf(metricOf(metric)).some((i) => unbound.has(i))) continue;
      for (const input of inputsOf(metricOf(metric)).filter((i) =>
        socialPeriodInputs.includes(i),
      )) {
        warnings.push({ code: "not_by_period", metric, input, periods: bySocialPeriod.stored });
      }
    }
  }
  // A source's own breakdown can have many values (Search Console keeps hundreds of queries a
  // day), and times many periods would answer millions of rows, mostly 0: refuse that answer
  // before filling it in. The rows read are bounded by the range already. Campaign and custom
  // breakdowns answer as they always have.
  const limit = query.maxRows ?? MAX_QUERY_ROWS;
  if (columns.length > 0 && asked.length * groups.size > limit) {
    throw new QueryError(
      `this would answer more than ${limit} rows (${groups.size} groups): filter it, or ask for fewer periods`,
    );
  }
  // Distinct inputs (ADR 0034), counted in the database once per asked period and group, never
  // added up from days or connections. Connections read together unless they feed different
  // platform groups; a platform filter leaves out the connections it drops.
  for (const [input, bindings] of bound) {
    const binding = bindings[0];
    if (!binding?.distinct || ids.length === 0 || asked.length === 0) continue;
    if (bindings.length > 1) throw new Error(`${input} is distinct and reads more than one table`);
    const parts = new Map<string, string[]>();
    const platforms = binding.providers;
    for (const { id, provider } of accounts) {
      if (platforms && !platforms.includes(provider)) continue;
      const source = split?.source(id);
      if (source && !source.kept) continue;
      const part = source?.group === undefined ? ALL : groupKey(source.group);
      parts.set(part, [...(parts.get(part) ?? []), id]);
    }
    for (const [part, reading] of parts) {
      const by = split?.groupBy;
      const rows = await readDistinct(
        tx,
        binding,
        ids,
        reading,
        asked,
        by,
        filtersOf(query.filter),
      );
      for (const row of rows) {
        const group = by === undefined ? ALL : by === "platform" ? part : groupKey(row.value);
        groupOf(group);
        const inputs = counted.get(group) ?? new Map<string, Map<number, number>>();
        counted.set(group, inputs);
        const byPeriod = inputs.get(input) ?? new Map<number, number>();
        inputs.set(input, byPeriod);
        byPeriod.set(row.period, (byPeriod.get(row.period) ?? 0) + row.count);
      }
    }
  }
  // A day the source reported with no rows in a group (or none left by the filter) is 0 there,
  // not missing (ADR 0009).
  // Split or filtered by campaign, a group with rows takes 0s only from the connections whose
  // campaigns it holds: a LinkedIn campaign has no ad conversions on a day Google reported some,
  // since LinkedIn reports none (ADR 0032). A filter nothing matched is no data. A group a
  // comparison asks for with none in range takes them from every connection, as before.
  // A picked metric (ADR 0044) takes none: the platform never gives its zeros and a custom
  // field may have no value at all for a group ("(not set)" has no quote value), so a group or
  // day without its rows is no data, as `wh.picked_daily` stores it.
  for (const [group, sums] of groups) {
    const held = perCampaign ? members.get(group) : undefined;
    if (perCampaign && group === ALL && !held) continue;
    for (const [input, days] of sums) {
      // Nor a monthly level (ADR 0022): a month without its row is no data, never 0.
      if (isPickedMetricKey(baseInput(input)) || isMonthly(input)) continue;
      for (const [connectionId, seen] of reported.get(input) ?? []) {
        const own = split?.source(connectionId).group;
        if (own !== undefined && groupKey(own) !== group) continue;
        if (held && !held.has(connectionId)) continue;
        for (const day of seen) if (!days.has(day)) days.set(day, new Map());
      }
    }
  }
  // One custom key across a brand's sheets is one metric (ADR 0015), but nothing says the sheets
  // count in the same currency or unit: say so when more than one fed the answer.
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  for (const metric of query.metrics) {
    const fed = sources.get(metric);
    if (!fed || fed.size < 2) continue;
    const named = [...fed].map((id) => ({ id, name: names.get(id) ?? "" }));
    named.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    warnings.push({ code: "custom_metric_mixed_sources", metric, connections: named });
  }

  const rates = await fxTable(tx, currencies, answerCurrency, query.from, to);
  const missing = new Map<string, string>(); // currency -> first day without a rate
  const dailyByGroup = new Map<string, Map<string, Map<string, DayValue>>>();
  for (const [group, sums] of groups) {
    const daily = new Map<string, Map<string, DayValue>>();
    dailyByGroup.set(group, daily);
    for (const [input, days] of sums) {
      const converted = new Map<string, DayValue>();
      daily.set(input, converted);
      for (const [day, byCurrency] of days) {
        let total: DayValue = new D(0);
        for (const [currency, amount] of byCurrency) {
          if (amount.isZero()) continue; // nothing to convert
          // A stored period's or a level's key ends in its day: its rate is that day's.
          const date = dayOf(day);
          const rate = rates.convert(date, currency);
          if (rate === null) {
            const first = missing.get(currency);
            if (first === undefined || date < first) missing.set(currency, date);
            total = "no_fx";
          } else if (total !== "no_fx") {
            total = total.plus(amount.times(rate));
          }
        }
        converted.set(day, total);
      }
    }
  }
  for (const [currency, date] of missing) {
    warnings.push({ code: "missing_fx_rate", currency, date });
  }
  // A month holding more than one stored row of a monthly input (two domains, markets or
  // connections) has no value: they're levels, never added (ADR 0002, 0022).
  const severalRows = new Set<string>();
  for (const [cell, subjects] of monthRows) {
    if (subjects.size < 2) continue;
    const [group = "", input = "", day = ""] = cell.split("\u0000");
    dailyByGroup.get(group)?.get(input)?.delete(day);
    severalRows.add(input);
  }
  const approximate = query.metrics.filter((key) => {
    const metric = metricOf(key);
    return isRate(metric) && metric.approximate && inputsOf(metric).every((i) => bound.has(i));
  });
  // The rows the share was read from: the campaigns' own, or the ad groups' by `ad.ad_group`.
  for (const key of approximate) {
    const metric = metricOf(key);
    const read = isRate(metric) ? bound.get(metric.denominator)?.[0] : undefined;
    if (!read || read.table !== adSearchShareDaily) continue;
    const only = read.connectionIds;
    const reading = only ? ids.filter((id) => only.includes(id)) : ids;
    if (reading.length === 0) continue;
    const [capped] = await tx
      .select({ one: sql<number>`1` })
      .from(adSearchShareDaily)
      .where(
        and(
          inArray(adSearchShareDaily.connectionId, reading),
          between(adSearchShareDaily.date, query.from, to),
          eq(adSearchShareDaily.capped, true),
          read.rows,
        ),
      )
      .limit(1);
    if (capped) warnings.push({ code: "approximate_bound", metric: key });
  }

  const groupKeys = [...dailyByGroup.keys()].sort(compareGroups);
  const unconverted = new Set<string>();
  const rows = asked.flatMap((period, index) =>
    groupKeys.map((group) => {
      const row: PeriodRow = {
        ...period,
        ...(split?.groupBy ? { dimensions: { [split.groupBy]: groupValue(group) } } : {}),
        values: {},
      };
      for (const key of query.metrics) {
        const value = valueFor(
          key,
          period,
          dailyByGroup.get(group) ?? new Map(),
          unbound,
          (input) => counted.get(group)?.get(input)?.get(index) ?? 0,
          byPeriod.values.get(group)?.get(period.from),
          definitionOf(key),
        );
        if (value === NO_FX) unconverted.add(cellKey(row, key));
        row.values[key] = value === NO_FX ? null : value;
        const metric = definitionOf(key);
        if (query.parts && isRate(metric)) {
          // From the same day values its value divides.
          const days = dayValues(
            metric,
            period,
            dailyByGroup.get(group) ?? new Map(),
            unbound,
            (input) => counted.get(group)?.get(input)?.get(index) ?? 0,
            byPeriod.values.get(group)?.get(period.from),
          );
          (row.ratios ??= {})[key] =
            days === null || days === NO_FX
              ? { numerator: null, denominator: null }
              : rateParts(metric, days);
        }
      }
      return row;
    }),
  );
  // A level read on the day before a period with nothing that day (ADR 0048): no guess, a warning
  // naming the first such day, where the source reported anything in range at all.
  for (const metric of query.metrics) {
    const inputs = inputsOf(definitionOf(metric));
    const opening = inputs.find(isOpening);
    if (opening === undefined || inputs.some((i) => unbound.has(i))) continue;
    const fed = inputs.some((i) =>
      [...(reported.get(i)?.values() ?? [])].some((days) => days.size > 0),
    );
    if (!fed) continue;
    const held = new Set<string>();
    for (const daily of dailyByGroup.values()) {
      for (const key of daily.get(opening)?.keys() ?? []) held.add(dayOf(key));
    }
    const missing = asked.map((p) => addDays(p.from, -1)).find((day) => !held.has(day));
    if (missing !== undefined) {
      warnings.push({ code: "no_snapshot", metric, input: opening, date: missing });
    }
  }
  for (const metric of query.metrics) {
    const m = definitionOf(metric);
    if (isRate(m) || !m.byPeriod || unbound.has(m.key)) continue;
    // No source reported it at all (no GA4 property): there's nothing a period could add up.
    const fed = [...(reported.get(m.key)?.values() ?? [])].some((days) => days.size > 0);
    if (!fed) continue;
    const unstored = m.monthly
      ? asked.some((p) => storedPeriod(p) !== "month")
      : asked.some((p) => storedPeriod(p) === null);
    if (unstored || severalRows.has(m.key)) {
      warnings.push({ code: "not_by_period", metric, input: m.key });
    }
  }
  return {
    ...empty,
    rows,
    periods: asked,
    warnings,
    unconverted,
    ...(split?.lookups.length ? { lookups: split.lookups } : {}),
  };
}

/**
 * The stored period a result row is exactly, for a measure kept per day, ISO week and month
 * (ADR 0002, 0033): a single day, a Monday-to-Sunday week, or a whole calendar month. Null for any
 * other span, which can't be added up from them.
 */
export function storedPeriod(period: { from: string; to: string }): StoredPeriod | null {
  if (period.from === period.to) return "day";
  const start = new Date(`${period.from}T00:00:00Z`);
  if (start.getUTCDay() === 1 && daysBetween(period.from, period.to) === 6) return "week";
  const last = toDay(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  if (start.getUTCDate() === 1 && period.to === last) return "month";
  return null;
}

/** Inputs each ad platform credits itself with, so two platforms may claim one conversion. */
/**
 * The platforms' own claims that can overlap (ADR 0032), by input: the platforms whose claims can
 * be the same sale or lead as another's. LinkedIn's leads are its own Lead Gen Form fills, which no
 * other platform sees, so they overlap with nothing.
 */
export const SELF_CREDITED: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "ad_conversions",
    new Set([
      "google-ads",
      "meta-ads",
      "tiktok-ads",
      "microsoft-ads",
      "amazon-ads",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
      "criteo",
      "adroll",
      "mntn",
    ]),
  ],
  [
    "ad_conversion_value",
    new Set([
      "google-ads",
      "meta-ads",
      "tiktok-ads",
      "microsoft-ads",
      "amazon-ads",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
      "criteo",
      "adroll",
      "mntn",
    ]),
  ],
  ["ad_leads", new Set(["google-ads", "meta-ads", "pinterest-ads"])],
  // Leads across sources (ADR 0049): CallRail can send calls to GA4 as events, and one form is
  // often a GA4 key event too, so GA4's leads and CallRail's can be the same lead.
  ["leads", new Set(["ga4", "callrail"])],
]);

/** Counts a platform rounds, by input: YouTube's subscriber count (ADR 0022). */
export const ROUNDED: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["followers", new Set(["youtube"])],
]);

/** The single group of an ungrouped query. */
const ALL = "all";
const groupKey = (value: string | null) => (value === null ? "none" : `=${value}`);
const groupValue = (key: string) => (key.startsWith("=") ? key.slice(1) : null);
/** Groups by value, "(not set)" last. */
export function compareGroups(a: string, b: string): number {
  const [x, y] = [groupValue(a), groupValue(b)];
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return x.localeCompare(y);
}

interface Split {
  /**
   * The dimensions the query groups or filters by other than `platform`, which every input has:
   * an input splits only when it has them all.
   */
  dimensions: string[];
  /**
   * What a binding must carry to split by them all (ADR 0043): each built-in dimension itself, and
   * for a custom one what it reads (`fieldNeeds`), so a field over `web.page` reads GA4's page
   * re-cut. `campaign_name` stands for a campaign.
   */
  needs: string[];
  /** The same for one of `dimensions`. */
  needsOf(dimension: string): string[];
  /**
   * The custom dimensions that read a column dimension. They can't regroup a distinct count or a
   * stored period: people under two raw values with one name would be counted twice.
   */
  regrouping: string[];
  /**
   * ADR 0043, settled at build: a field applies to every source, a row lacking one of its reads falling through its rules. `strict`: the built-in
   * dimensions, which a binding must carry. `reads`: what the fields read that a binding may.
   */
  soft: {
    strict: string[];
    reads: string[];
    custom: string[];
    readsOf(key: string): string[];
    fallbackReadsOf(key: string): string[];
  };
  groupBy: string | undefined;
  /**
   * With a lookup among what the query groups or filters by, directly or through a field (ADR
   * 0043): which connections it applies to, and the dimension to name when it doesn't. Null
   * otherwise.
   */
  scope: {
    applies(account: { id: string; provider: string }): boolean;
    dimension: string;
  } | null;
  /** The lookups used, each with the raw values it had no entry for in the rows kept so far. */
  lookups: LookupRead[];
  /**
   * Where a row goes: its group, and whether every filter keeps it. `dims` are the row's own
   * values of the column dimensions the query uses.
   */
  place(
    connectionId: string,
    campaignId: string,
    dims: Readonly<Record<string, string | null>>,
  ): { group: string | null; kept: boolean };
  /**
   * What a connection's reported days count toward: `kept` when its platform passes any platform
   * filter; `group`, when grouping by platform, the one group it feeds (undefined: every group).
   */
  source(connectionId: string): { kept: boolean; group: string | null | undefined };
}

const BUILT_IN = new Set<string>(BUILT_IN_DIMENSIONS);
/**
 * A dimension of the sources' own, not one of the brand's custom dimensions: a built-in one, or a
 * source's picked one (ADR 0044), read from its rows' own column like a built-in one is.
 */
const isOwnDimension = (d: string): boolean => BUILT_IN.has(d) || isPickedDimensionKey(d);
/** What a `where` condition's field answers for a row that meets it. */
const HOLDS = "1";

/** A query's filters as a list, whichever way it gave them. */
export function filtersOf(filter: MetricQuery["filter"]): readonly DimensionFilter[] {
  if (filter === undefined) return [];
  return isList(filter) ? filter : [filter];
}
const isList = (f: DimensionFilter | readonly DimensionFilter[]): f is readonly DimensionFilter[] =>
  Array.isArray(f);

/**
 * Reads what the query groups or filters by, so each fact row can be placed: its connection's
 * platform, or its campaign's name or custom dimension values. Null when it does neither.
 */
async function campaignSplit(
  tx: ScopedTx,
  query: MetricQuery,
  accounts: readonly { id: string; provider: string }[],
): Promise<Split | null> {
  const { groupBy } = query;
  const asked = filtersOf(query.filter);
  if (new Set(asked.map((f) => f.dimension)).size !== asked.length) {
    throw new QueryError("filter each dimension once");
  }
  // Each `where` condition is a field of its own whose rule answers HOLDS, filtered to that value.
  const conditions = (query.where ?? []).map((c, i): [string, FieldRules] => [
    `${WHERE_KEY}${i}`,
    { rules: [{ match: c.match, when: [...c.when], then: { value: HOLDS } }], fallback: null },
  ]);
  const filters = [...asked, ...conditions.map(([key]) => ({ dimension: key, values: [HOLDS] }))];
  if (groupBy === undefined && filters.length === 0) return null;
  const keys = [...(groupBy === undefined ? [] : [groupBy]), ...filters.map((f) => f.dimension)];
  const custom = keys.filter((k) => !isOwnDimension(k));
  const dimensions = [...new Set(keys.filter((k) => k !== "platform"))];
  let fields: FieldSet = new Map();
  let lookups: LookupRead[] = [];
  if (custom.length > 0) {
    const all = await listBrandFields(tx, query.brandId);
    const loaded = await withLookups(
      tx,
      query.brandId,
      new Map<string, FieldRules>([...all.map((f) => [f.key, f] as const), ...conditions]),
      custom,
    );
    fields = loaded.fields;
    lookups = loaded.lookups;
    const enabled = new Set([
      ...all.filter((f) => f.enabled).map((f) => f.key),
      ...lookups.map((l) => l.key),
      ...conditions.map(([key]) => key),
    ]);
    for (const key of custom) {
      if (!enabled.has(key)) {
        throw new QueryError(`${key} is not one of the brand's custom dimensions`);
      }
    }
  }
  const providers = new Map(accounts.map((a) => [a.id, a.provider]));
  const campaigns = await campaignsOf(
    tx,
    accounts.map((a) => a.id),
  );
  const wanted = filters.map((f) => ({ key: f.dimension, values: new Set(f.values) }));
  const platformOf = (connectionId: string) => providers.get(connectionId) ?? null;
  const placed = new Map<string, { group: string | null; kept: boolean }>();
  const needsOf = (d: string): string[] => (isOwnDimension(d) ? [d] : fieldNeeds(fields, d));
  const customKeys = dimensions.filter((d) => !isOwnDimension(d));
  // Each field over a lookup applies to its lookups' sources only; every one the query uses must.
  const scoped = customKeys.flatMap((k) => {
    const sources = lookupSourcesOf(fields, k);
    return sources.length > 0 ? [{ key: k, sources }] : [];
  });
  const applies = (a: { id: string; provider: string }) =>
    scoped.every(({ sources }) => sources.some((s) => isOfSource(s, a)));
  const appliesTo = (connectionId: string) =>
    applies({ id: connectionId, provider: providers.get(connectionId) ?? "" });
  const unnamed = new Map(lookups.map((l) => [l.key, new Set<string>()]));
  return {
    dimensions,
    needs: [...new Set(dimensions.flatMap(needsOf))],
    needsOf,
    // Distinct counts and stored periods can't be regrouped by a field: one person under two
    // values a field names alike would count twice, and their rows carry no campaign to read.
    regrouping: customKeys,
    soft: {
      strict: dimensions.filter((d) => isOwnDimension(d)),
      reads: [...new Set(customKeys.flatMap((k) => fieldReadsOf(fields, k)))],
      custom: customKeys,
      readsOf: (k) => fieldReadsOf(fields, k),
      fallbackReadsOf: (k) => fallbackReadsOf(fields, k),
    },
    groupBy,
    scope: scoped[0] ? { applies, dimension: scoped[0].key } : null,
    get lookups() {
      return lookups.map((l) => ({
        ...l,
        unnamed: [...(unnamed.get(l.key) ?? [])].sort(byText).slice(0, MAX_UNNAMED),
      }));
    },
    source(connectionId) {
      const platform = platformOf(connectionId);
      return {
        kept:
          wanted.every((f) => f.key !== "platform" || f.values.has(platform)) &&
          appliesTo(connectionId),
        group: groupBy === "platform" ? platform : undefined,
      };
    },
    place(connectionId, campaignId, dims) {
      const id = JSON.stringify([connectionId, campaignId, dims]);
      let p = placed.get(id);
      if (!p) {
        const campaign = campaigns(connectionId, campaignId);
        const misses: [string, string][] = [];
        // A read the row's source doesn't carry fails its conditions, and a lookup isn't read on
        // another source's rows.
        const values = fieldValues(
          fields,
          campaign,
          dims,
          (f) => {
            if (f === "campaign_name" || f === "campaign_type") return campaignId !== "";
            if (isColumnKey(f)) return Object.hasOwn(dims, f);
            const lookup = fields.get(f)?.lookup;
            return lookup
              ? isOfSource(lookup.source, {
                  id: connectionId,
                  provider: providers.get(connectionId) ?? "",
                })
              : true;
          },
          (lookup, raw) => misses.push([lookup, raw]),
        );
        const valueOf = (key: string): string | null => {
          if (key === "platform") return platformOf(connectionId);
          if (isColumnKey(key)) return columnValue(dims[key] ?? null);
          if (key === "campaign_name") {
            const name = campaign.campaign_name;
            return name === null || name.trim() === "" ? null : name;
          }
          return values(key);
        };
        p = {
          group: groupBy === undefined ? null : valueOf(groupBy),
          kept: appliesTo(connectionId) && wanted.every((f) => f.values.has(valueOf(f.key))),
        };
        if (p.kept) for (const [lookup, raw] of misses) unnamed.get(lookup)?.add(raw);
        placed.set(id, p);
      }
      return p;
    },
  };
}

/** Code-point order, the same on every machine and locale. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The brand's fields with each lookup the query's custom keys reach compiled in (ADR 0043): a
 * lookup is read like a field. A field and a lookup can't share a key
 * (refused on save); if one ever does, the field answers. Only the lookups reached are read.
 */
async function withLookups(
  tx: ScopedTx,
  brandId: string,
  fields: Map<string, FieldRules>,
  keys: readonly string[],
): Promise<{ fields: FieldSet; lookups: LookupRead[] }> {
  const all = (await listBrandLookups(tx, brandId)).filter((l) => !fields.has(l.key));
  if (all.length === 0) return { fields, lookups: [] };
  const byKey = new Map(all.map((l) => [l.key, l]));
  const reached = new Set<string>();
  const visit = (key: string) => {
    if (reached.has(key)) return;
    reached.add(key);
    const def = fields.get(key);
    for (const read of def ? customReads(def) : []) visit(read);
  };
  for (const key of keys) visit(key);
  const used = [...reached].flatMap((k) => byKey.get(k) ?? []);
  if (used.length === 0) return { fields, lookups: [] };
  const entries = await listEntriesOf(
    tx,
    used.map((l) => l.id),
  );
  const lookups: LookupRead[] = [];
  for (const l of used) {
    const list = entries.get(l.id) ?? [];
    fields.set(
      l.key,
      compileLookup({
        source: l.source,
        dimension: l.dimension,
        fallback: l.fallback,
        entries: list,
      }),
    );
    lookups.push({
      key: l.key,
      label: l.label,
      source: l.source,
      dimension: l.dimension,
      fallback: l.fallback.kind,
      entries: list.length,
      updatedAt: l.updatedAt,
      unnamed: [],
    });
  }
  return { fields, lookups };
}

/**
 * A column dimension's value as results give it: the source's own text, with GA4's `(not set)` and
 * an empty value null, shown as "(not set)" like any dimension's missing value (ADR 0032).
 */
function columnValue(value: string | null): string | null {
  if (value === null || value.trim() === "" || value === "(not set)") return null;
  return value;
}

/** A lookup of each campaign's attributes on the brand's connections. */
async function campaignsOf(
  tx: ScopedTx,
  ids: readonly string[],
): Promise<(connectionId: string, campaignId: string) => Campaign> {
  if (ids.length === 0) return () => NO_CAMPAIGN;
  const accounts = new Map(
    (
      await tx
        .select({ id: connections.id, provider: connections.provider, name: connections.name })
        .from(connections)
        .where(inArray(connections.id, [...ids]))
    ).map((c) => [c.id, c]),
  );
  const named = new Map(
    (
      await tx
        .select({
          connectionId: adCampaigns.connectionId,
          campaignId: adCampaigns.campaignId,
          name: adCampaigns.name,
          type: adCampaigns.campaignType,
        })
        .from(adCampaigns)
        .where(inArray(adCampaigns.connectionId, [...ids]))
    ).map((c) => [`${c.connectionId}/${c.campaignId}`, c]),
  );
  return (connectionId, campaignId) => {
    const account = accounts.get(connectionId);
    const campaign = named.get(`${connectionId}/${campaignId}`);
    return {
      campaign_name: campaign?.name ?? null,
      campaign_type: campaign?.type ?? null,
      platform: account?.provider ?? null,
      account_name: account?.name ?? null,
    };
  };
}

export interface CampaignTotal {
  campaign: Campaign;
  /** In the brand's currency; null when a day had no FX rate. */
  spend: string | null;
  clicks: string;
}

/**
 * Each of the brand's campaigns with spend or clicks over `from`..`to`, with what rules read, so
 * the Fields page can preview a field as it's edited (ADR 0014). Read through the same bindings
 * and FX as queries, biggest spend first.
 */
export async function campaignTotals(
  tx: ScopedTx,
  brandId: string,
  from: string,
  to: string,
): Promise<{ currency: string; campaigns: CampaignTotal[] }> {
  const [brand] = await tx
    .select({ currency: brands.reportingCurrency })
    .from(brands)
    .where(eq(brands.id, brandId));
  if (!brand) throw new QueryError(`brand ${brandId} not found`, "not_found");
  const accounts = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)));
  const totals = new Map<string, { spend: Map<string, Map<string, Decimal>>; clicks: Decimal }>();
  const currencies = new Set<string>();
  const entry = (id: string) => {
    let t = totals.get(id);
    if (!t) totals.set(id, (t = { spend: new Map(), clicks: new D(0) }));
    return t;
  };
  for (const input of ["spend", "clicks"] as const) {
    const resolved = resolveInput(input, "whole_store");
    if ("unbound" in resolved || accounts.length === 0) continue;
    for (const b of resolved.bindings) {
      for (const row of await readBinding(tx, b, accounts, from, to, true)) {
        const t = entry(`${row.connection_id}/${row.campaign_id ?? ""}`);
        if (input === "clicks") {
          t.clicks = t.clicks.plus(row.value);
          continue;
        }
        const currency = row.currency ?? brand.currency;
        currencies.add(currency);
        const day = t.spend.get(row.day) ?? new Map<string, Decimal>();
        t.spend.set(row.day, day);
        day.set(currency, (day.get(currency) ?? new D(0)).plus(row.value));
      }
    }
  }
  const rates = await fxTable(tx, currencies, brand.currency, from, to);
  const lookup = await campaignsOf(
    tx,
    accounts.map((a) => a.id),
  );
  const campaigns: CampaignTotal[] = [];
  for (const [id, t] of totals) {
    // The connection id is a UUID; the campaign id is the platform's and may hold anything.
    const slash = id.indexOf("/");
    const [connectionId, campaignId] = [id.slice(0, slash), id.slice(slash + 1)];
    let spend: Decimal | null = new D(0);
    for (const [day, byCurrency] of t.spend) {
      for (const [currency, amount] of byCurrency) {
        if (amount.isZero() || spend === null) continue;
        const rate = rates.convert(day, currency);
        spend = rate === null ? null : spend.plus(amount.times(rate));
      }
    }
    campaigns.push({
      campaign: lookup(connectionId, campaignId),
      spend: spend === null ? null : spend.toFixed(),
      clicks: t.clicks.toFixed(),
    });
  }
  campaigns.sort(
    (a, b) =>
      new D(b.spend ?? 0).cmp(a.spend ?? 0) ||
      (a.campaign.campaign_name ?? "￿").localeCompare(b.campaign.campaign_name ?? "￿"),
  );
  return { currency: brand.currency, campaigns };
}

const NO_CAMPAIGN: Campaign = {
  campaign_name: null,
  campaign_type: null,
  platform: null,
  account_name: null,
};

/**
 * How far each stream landing these tables has synced, across the brand's enabled connections
 * (sync_state.complete_through). A stream that has never finished a clean run has landed nothing,
 * so it holds nothing back.
 */
export async function syncedThrough(
  tx: ScopedTx,
  ids: readonly string[],
  tables: ReadonlySet<PgTable>,
  /** A table read only on these platforms waits only for their streams; absent or null, all. */
  onlyFor?: ReadonlyMap<PgTable, ReadonlySet<string> | null>,
): Promise<{ connectionId: string; stream: string; completeThrough: string }[]> {
  const feeding = mappings.tableFeeds.filter(
    (m) => tables.has(m.table) && (onlyFor?.get(m.table)?.has(m.provider) ?? true),
  );
  // Picked fields land through the picked stream of whichever connector picked them (ADR 0044).
  const picked = tables.has(pickedDaily);
  if (ids.length === 0 || (feeding.length === 0 && !picked)) return [];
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
          ...(picked ? [eq(syncState.stream, PICKED_FIELDS_STREAM)] : []),
        ),
      ),
    )
    .orderBy(syncState.completeThrough, syncState.connectionId, syncState.stream);
  return rows.flatMap((r) =>
    r.completeThrough === null ? [] : [{ ...r, completeThrough: r.completeThrough }],
  );
}

/**
 * The days each connection's streams feeding a binding's table have synced, within `from`..`to`:
 * from the backfill's first day (`backfilled_from`) through `complete_through`, for a binding whose
 * connector writes no row for a day with nothing to count (ADR 0049). A connection never synced
 * cleanly has none.
 */
async function syncedDays(
  tx: ScopedTx,
  binding: Binding,
  accounts: readonly { id: string; provider: string }[],
  from: string,
  to: string,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const feeds = mappings.tableFeeds.filter(
    (m) => m.table === binding.table && (binding.providers?.includes(m.provider) ?? true),
  );
  const own = accounts.filter(
    (a) =>
      feeds.some((f) => f.provider === a.provider) &&
      (binding.connectionIds?.includes(a.id) ?? true),
  );
  if (own.length === 0) return out;
  const providerOf = new Map(own.map((a) => [a.id, a.provider]));
  const rows = await tx
    .select({
      connectionId: syncState.connectionId,
      stream: syncState.stream,
      backfilledFrom: syncState.backfilledFrom,
      completeThrough: syncState.completeThrough,
    })
    .from(syncState)
    .where(
      and(
        inArray(
          syncState.connectionId,
          own.map((a) => a.id),
        ),
        isNotNull(syncState.backfilledFrom),
        isNotNull(syncState.completeThrough),
      ),
    );
  for (const r of rows) {
    const provider = providerOf.get(r.connectionId);
    if (!feeds.some((f) => f.provider === provider && f.stream === r.stream)) continue;
    if (r.backfilledFrom === null || r.completeThrough === null) continue;
    const first = r.backfilledFrom > from ? r.backfilledFrom : from;
    const last = r.completeThrough < to ? r.completeThrough : to;
    const days = out.get(r.connectionId) ?? [];
    for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
    out.set(r.connectionId, days);
  }
  return out;
}

function valueFor(
  key: string,
  period: { from: string; to: string },
  daily: Map<string, Map<string, DayValue>>,
  unbound: Set<string>,
  countOf: (input: string) => number,
  /** The period inputs' values from the one stored row this row covers, if it covers one. */
  stored: Readonly<Record<string, string>> | undefined,
  metric = metricOf(key),
): string | null | typeof NO_FX {
  if (!isRate(metric) && metric.byPeriod) {
    // Distinct people: the one stored value for exactly this period, never a sum of others.
    if (unbound.has(metric.key)) return null;
    const grain = storedPeriod(period);
    const value = grain ? daily.get(metric.key)?.get(`${grain}:${period.from}`) : undefined;
    return value === undefined ? null : value === NO_FX ? NO_FX : value.toFixed();
  }
  const days = dayValues(metric, period, daily, unbound, countOf, stored);
  if (days === null || days === NO_FX) return days;
  const value = aggregate(metric, days);
  return value === null ? null : new D(value).toFixed();
}

/**
 * The day values a metric is aggregated from over a period: null when an input has no source or no
 * stored period, NO_FX when an amount in it has no rate.
 */
function dayValues(
  metric: MetricDefinition,
  period: { from: string; to: string },
  daily: Map<string, Map<string, DayValue>>,
  unbound: Set<string>,
  countOf: (input: string) => number,
  stored: Readonly<Record<string, string>> | undefined,
): DailyValues[] | null | typeof NO_FX {
  const byDay = new Map<string, Record<string, string>>();
  for (const input of inputsOf(metric)) {
    if (unbound.has(input)) return null;
    if (isPeriodInput(input)) {
      const value = stored?.[input];
      if (value === undefined) return null;
      byDay.set(period.from, { ...byDay.get(period.from), [input]: value });
      continue;
    }
    if (isLevel(input)) {
      // A level (ADR 0022): each subject's latest day in the period, added across subjects. One
      // read on the day before (ADR 0048) takes exactly that day's value, or has none.
      const before = isOpening(input) ? addDays(period.from, -1) : null;
      const latest = new Map<string, { day: string; value: DayValue }>();
      for (const [key, value] of daily.get(input) ?? []) {
        const day = dayOf(key);
        if (before !== null ? day !== before : day < period.from || day > period.to) continue;
        const subject = key.slice(0, key.length - day.length - 1);
        const seen = latest.get(subject);
        if (!seen || day > seen.day) latest.set(subject, { day, value });
      }
      if (latest.size === 0) continue;
      let total = new D(0);
      for (const { value } of latest.values()) {
        if (value === NO_FX) return NO_FX;
        total = total.plus(value);
      }
      byDay.set(period.to, { ...byDay.get(period.to), [input]: total.toFixed() });
      continue;
    }
    if (isCumulative(input)) {
      // A running total (ADR 0022, 0047): every day up to the period's last, set on that day so
      // the period's sum is the total. No day on or before it is no data.
      let total: Decimal | null = null;
      for (const [day, value] of daily.get(input) ?? []) {
        if (day > period.to) continue;
        if (value === NO_FX) return NO_FX;
        total = (total ?? new D(0)).plus(value);
      }
      if (total !== null)
        byDay.set(period.to, { ...byDay.get(period.to), [input]: total.toFixed() });
      continue;
    }
    const distinct = metricOf(baseInput(input)).aggregation === "distinct";
    // A distinct input's period value is its own count (ADR 0034), set on the period's first
    // reported day so the sum over days is that count; with no day reported, it has no data.
    let first: string | null = null;
    for (const [day, value] of daily.get(input) ?? []) {
      if (day < period.from || day > period.to) continue;
      // A partly converted sum is never returned (ADR 0009).
      if (value === NO_FX) return NO_FX;
      if (distinct) {
        if (first === null || day < first) first = day;
        continue;
      }
      byDay.set(day, { ...byDay.get(day), [input]: value.toFixed() });
    }
    if (first !== null) byDay.set(first, { ...byDay.get(first), [input]: String(countOf(input)) });
  }
  return [...byDay].map(([date, values]) => ({ date, values }));
}

/** Whether an input is a level read as each subject's latest day (`last`, ADR 0022). */
function isLevel(input: string): boolean {
  return metricOf(baseInput(input)).aggregation === "last";
}

/** The first day a running total reads from: the warehouse's partition floor (ADR 0002). */
const CUMULATIVE_FROM = "2000-01-01";

/** Whether an input is a running total, every day up to each period's last (ADR 0022, 0047). */
function isCumulative(input: string): boolean {
  return metricOf(baseInput(input)).aggregation === "cumulative";
}

/** Whether an input is stored per calendar month, a level never summed (ADR 0022). */
function isMonthly(input: string): boolean {
  const metric = metricOf(baseInput(input));
  return !isRate(metric) && metric.monthly === true;
}

/** Whether an input is a level read on the day before each period starts (ADR 0048). */
function isOpening(input: string): boolean {
  const metric = metricOf(baseInput(input));
  return !isRate(metric) && metric.opening === true;
}

/** What a level's row is the level of: its connection, and the binding's subject in it. */
function subjectKey(row: RawRow): string {
  return JSON.stringify([row.connection_id, row.subject]);
}

/** The day a daily key ends in: a day, a stored period's first day, or a level's day. */
function dayOf(key: string): string {
  return key.slice(key.lastIndexOf(":") + 1);
}

function metricOf(key: string) {
  const metric = metricDefinition(key);
  if (!metric) throw new QueryError(`unknown metric ${key}`);
  return metric;
}

function checkQuery(query: MetricQuery): void {
  if (query.metrics.length === 0) throw new QueryError("ask for at least one metric");
  for (const key of query.metrics) {
    if (!metricDefinition(key)) throw new QueryError(`unknown metric ${key}`);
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
  if (query.currency !== undefined && !/^[A-Z]{3}$/.test(query.currency)) {
    throw new QueryError(`${query.currency} is not a currency code`);
  }
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  for (const id of query.connectionIds ?? []) {
    if (!UUID.test(id)) throw new QueryError(`${id} is not a connection id`);
  }
  for (const p of query.periods ?? []) {
    if (!isDay(p.from) || !isDay(p.to) || p.from > p.to || p.from < query.from || p.to > query.to) {
      throw new QueryError(`period ${p.from}..${p.to} is not inside ${query.from}..${query.to}`);
    }
  }
}

interface RawRow extends Record<string, unknown> {
  day: string;
  currency: string | null;
  connection_id: string;
  /** Set when the read is per campaign. */
  campaign_id: string | null;
  /** For a level, what besides the connection the row is the level of (Binding.subject). */
  subject: string | null;
  value: string;
}
interface BindingRow extends RawRow {
  /** The row's values of the column dimensions read, by key. */
  dims: Record<string, string | null>;
}

async function readBinding(
  tx: ScopedTx,
  b: Binding,
  accounts: readonly { id: string; provider: string }[],
  from: string,
  to: string,
  perCampaign = false,
  dimensions: readonly string[] = [],
): Promise<BindingRow[]> {
  // Every row of the table counts toward which days were reported; only filtered rows count
  // toward the value, so a reported day with no matching rows is 0.
  // Only the binding's connections, and only its platforms' (ADR 0032).
  const only = b.connectionIds;
  const platforms = b.providers;
  const reading = accounts
    .filter((a) => (!only || only.includes(a.id)) && (!platforms || platforms.includes(a.provider)))
    .map((a) => a.id);
  if (reading.length === 0) return [];
  const where = and(inArray(b.connectionId, reading), daysBetweenOf(b.date, from, to), b.rows);
  // A distinct binding's days only say what was reported: it's counted per period (readDistinct).
  const value = b.distinct
    ? sql`0`
    : b.filter
      ? sql`coalesce(sum(${b.measure}) filter (where ${b.filter}), 0)`
      : sql`sum(${b.measure})`;
  const campaign = perCampaign && b.campaignId ? b.campaignId : null;
  // Each column dimension the binding has, as d0, d1, ...: the caller only asks for ones it has.
  const columns = dimensions.flatMap((d) => {
    const column = bindingColumn(b, d);
    return column ? [{ key: d, column }] : [];
  });
  const picked = columns.map(
    ({ column }, i) => sql`, ${column}::text as ${sql.identifier(`d${i}`)}`,
  );
  const grouped = columns.map((_, i) => sql`, ${sql.raw(String(i + 7))}`);
  const result = await tx.execute<RawRow>(sql`
    select ${b.date}::text as day,
           ${b.currency ?? sql`null`}::text as currency,
           ${b.connectionId}::text as connection_id,
           ${campaign ?? sql`null`}::text as campaign_id,
           ${b.subject ?? sql`null`}::text as subject,
           (${value})::text as value
           ${sql.join(picked, sql``)}
      from ${b.table} ${joinsFor(
        b,
        columns.map((c) => c.key),
        accounts.map((a) => a.id),
      )}
     where ${where}
     group by 1, 2, 3, 4, 5${sql.join(grouped, sql``)}`);
  return result.rows.map((row) => ({
    ...row,
    dims: Object.fromEntries(
      columns.map(({ key }, i) => [key, (row[`d${i}`] as string | null) ?? null]),
    ),
  }));
}

/** The joins the column dimensions read need, given the brand's connections in reports. */
function joinsFor(b: Binding, dimensions: readonly string[], ids: readonly string[]): SQL {
  const joins = dimensions.flatMap((d) => b.joins?.[d as ColumnDimension]?.(ids) ?? []);
  return sql.join(joins, sql` `);
}

/** A column's value as results give it (columnValue), in SQL: blank and `(not set)` are null. */
/** Blank as JavaScript's trim() sees it: any whitespace, Unicode spaces and the BOM included. */
const BLANK = String.raw`^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$`;
const normalized = (column: PgColumn | SQL) =>
  sql`(case when ${column}::text ~ ${BLANK} or ${column}::text = '(not set)' then null
            else ${column}::text end)`;

/**
 * A distinct binding's count in each asked period (ADR 0034): `count(distinct)` over the
 * connections read, by the group-by column if the query groups by one. Column filters apply in
 * the query, so a customer under two filtered values is still one.
 */
async function readDistinct(
  tx: ScopedTx,
  b: Binding,
  ids: readonly string[],
  reading: readonly string[],
  asked: readonly { from: string; to: string }[],
  groupBy: string | undefined,
  filters: readonly DimensionFilter[],
): Promise<{ period: number; value: string | null; count: number }[]> {
  const only = b.connectionIds;
  const read = only ? reading.filter((id) => only.includes(id)) : reading;
  if (!b.distinct || read.length === 0 || asked.length === 0) return [];
  const columnOf = (d: string) => {
    const column = bindingColumn(b, d);
    if (!column) throw new Error(`${d} isn't a column of this binding`);
    return column;
  };
  const columnFilters = filters.filter((f) => isColumnKey(f.dimension));
  const by = groupBy !== undefined && isColumnKey(groupBy) ? groupBy : undefined;
  const used = [...new Set([...(by ? [by] : []), ...columnFilters.map((f) => f.dimension)])];
  const kept = columnFilters.map((f) => {
    const value = normalized(columnOf(f.dimension));
    const named = f.values.filter((v): v is string => v !== null);
    const either = [
      ...(named.length > 0
        ? [
            sql`${value} in (${sql.join(
              named.map((v) => sql`${v}`),
              sql`, `,
            )})`,
          ]
        : []),
      ...(f.values.includes(null) ? [sql`${value} is null`] : []),
    ];
    return either.length > 0 ? sql`(${sql.join(either, sql` or `)})` : sql`false`;
  });
  const from = asked.reduce((a, p) => (p.from < a ? p.from : a), asked[0]?.from ?? "");
  const to = asked.reduce((a, p) => (p.to > a ? p.to : a), asked[0]?.to ?? "");
  const list = sql.join(
    asked.map((p, i) => sql`(${i}::int, ${p.from}::date, ${p.to}::date)`),
    sql`, `,
  );
  const where = and(
    inArray(b.connectionId, [...read]),
    daysBetweenOf(b.date, from, to),
    b.rows,
    b.filter,
    ...kept,
  );
  const result = await tx.execute<{ period: number; value: string | null; count: number }>(sql`
    select p.i as period, ${by ? normalized(columnOf(by)) : sql`null::text`} as value,
           count(distinct ${b.distinct})::int as count
      from ${b.table} ${joinsFor(b, used, ids)}
      join (values ${list}) as p(i, from_day, to_day) on ${b.date} between p.from_day and p.to_day
     where ${where}
     group by 1, 2`);
  return result.rows;
}

/** Rates on each day into `target`, usually the brand's currency: direct, inverse, or across a shared base. */
export async function fxTable(
  tx: ScopedTx,
  seen: ReadonlySet<string>,
  target: string,
  from: string,
  to: string,
) {
  const currencies = new Set([...seen].filter((c) => c !== target));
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

/**
 * The data_retention warning for a range starting at `from`, when the install's report data limit
 * (or `months`, given) removed days before it (ADR 0025). Null otherwise.
 */
export function retentionWarning(
  from: string,
  months?: number | null,
  now: Date = new Date(),
): Extract<QueryWarning, { code: "data_retention" }> | null {
  const kept = months === undefined ? retentionSettings().whMonths : months;
  const removedBefore = keptFrom(kept, now);
  if (kept === null || removedBefore === null || from >= removedBefore) return null;
  return { code: "data_retention", months: kept, removedBefore };
}

/**
 * A binding's day within `from` to `to`: a column, or an expression (a post's publish day in the
 * brand's zone, ADR 0052).
 */
function daysBetweenOf(day: PgColumn | SQL, from: string, to: string): SQL {
  return sql`${day} between ${from}::date and ${to}::date`;
}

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
