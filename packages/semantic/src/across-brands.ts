/**
 * Many brands, side by side (ADR 0062): one answer per brand, never a total across them or across
 * sources (ADR 0042). For a plugin's `core.query` and `core.goals`. Each brand is read as the user
 * named, as backcast_app, in a transaction of its own that checks they're a member: whatever
 * narrows what a member sees narrows this too. A brand they can't see is left out without a word.
 *
 * A client (ADR 0060) gets their own brands, whose numbers they already read in the app, in a
 * read-only transaction, with shared targets alone whatever is asked for (`readerFor`).
 */
import { isCustomMetricQueryKey, QueryRequest, type QueryWarning } from "@backcast/core";
import {
  connections,
  getBrand,
  listBrands,
  NotAMemberError,
  postgresError,
  withMember,
  type BrandSummary,
  type MembershipRole,
  type ScopedTx,
  type TenantDatabase,
} from "@backcast/db";
import {
  targetSpan,
  type TargetReader,
  type TargetStatus,
  type TargetSummary,
} from "@backcast/goals";
import Decimal from "decimal.js";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { RatioParts } from "./aggregate.ts";
import { runQuery, type Compare } from "./api.ts";
import type { MetricDirection, MetricUnit } from "./catalog.ts";
import { metricKeySources } from "./custom-metrics.ts";
import { metricInfo } from "./metric-info.ts";
import { providerName } from "./provider-names.ts";
import { dayIn, QueryError, UUID } from "./query.ts";
import { brandBareKeyReads, parseSourcedKey, sourcedKeyProblem } from "./sources.ts";
import {
  isCumulative,
  loadAggregations,
  loadRunningTargets,
  loadTargetNames,
  partsCumulative,
  type MissingRate,
  type ProgressView,
} from "./target-progress.ts";
import { trimDecimal } from "./targets.ts";

/** The most brands one call covers. A call naming more is refused, never cut short. */
export const MAX_BRANDS_PER_CALL = 200;
/** How many brands a plugin's calls read at once, in one process: the app has the other sessions. */
export const BRANDS_AT_ONCE = 3;
/** The longest one statement of a brand's reads may take. */
export const BRAND_STATEMENT_TIMEOUT_MS = 10_000;
/** Brands not started this long into a call are answered `timed_out`. */
export const BRANDS_CALL_TIMEOUT_MS = 60_000;

/** The days to read, inclusive, each brand's in its own reporting time zone. */
export interface BrandDays {
  /** YYYY-MM-DD. */
  from: string;
  to: string;
}

/** Whose view of which brands. */
export interface BrandsScope {
  workspaceId: string;
  /** The member the answer is for: it holds only what they may see. */
  userId: string;
  /** Up to `MAX_BRANDS_PER_CALL`. One the user can't see is left out of the answer. */
  brandIds: readonly string[];
}

export interface BrandsQuery extends BrandsScope {
  /**
   * Each names its one source (`spend@meta-ads`), or is a custom metric (`metric.mer`), which a
   * brand without it answers `refused`.
   */
  metrics: readonly string[];
  range: BrandDays;
  /** Also answer for the period before, or the same dates a year earlier. */
  compare?: Compare;
  /** The ISO 4217 code to answer amounts in. Default: each brand's own. */
  currency?: string;
}

/**
 * Which targets someone gets: shared unless the caller asks for internal ones, and never internal
 * ones for a client, whatever it asks. Row level security hides them from a client as well.
 */
export function readerFor(role: MembershipRole, asked: TargetReader | undefined): TargetReader {
  return asked === "internal" && role !== "client" ? "internal" : "shared";
}

/** A brand that couldn't be answered, beside those that were. */
export interface BrandFailure {
  brandId: string;
  ok: false;
  /** `refused`: the query can't be answered for this brand, and `message` says why. */
  reason: "refused" | "timed_out" | "failed";
  message?: string;
}

/** What a ratio divides, so ratios can be totaled as a ratio of sums. */
export interface BrandRatioParts extends RatioParts {
  /** Both parts may be added across brands (in one currency, from the same source). */
  additive: boolean;
  /** With `compare`. */
  previousNumerator?: string | null;
  previousDenominator?: string | null;
}

export interface BrandMetric {
  metric: string;
  /** The metric with its source: "Spend · Meta Ads". */
  label: string;
  unit: MetricUnit;
  direction: MetricDirection;
  /**
   * Whether this metric, from the same source and in one currency, may be added across brands.
   * False for a ratio (add its parts instead), and for reach, people and levels.
   */
  additive: boolean;
  /** An exact decimal. Null is no data, never zero. */
  value: string | null;
  /** The same for the days compared with. Null without `compare`. */
  previous: string | null;
  /**
   * For a ratio. The value is numerator ÷ denominator, times 100 for a `percent` and 1,000 for
   * cost per thousand impressions. A custom metric has them when its last step divides two metrics.
   */
  parts?: BrandRatioParts;
}

export interface BrandAnswer {
  brandId: string;
  ok: true;
  /** What amounts are in: `currency` when asked for, else the brand's own. */
  currency: string;
  timeZone: string;
  /** The last day the values cover: earlier than `range.to` while a source is still syncing. */
  completeThrough: string;
  /** In the order asked. */
  metrics: BrandMetric[];
  /** Why a value is missing or partial: `missing_fx_rate`, `sync_behind`, `unbound_metric`… */
  warnings: QueryWarning[];
  compareRange?: BrandDays;
  compareWarnings?: QueryWarning[];
}

export interface BrandsGoalsQuery extends BrandsScope {
  /** Targets of engagements running in these days, as they stood on the last of them. */
  range: BrandDays;
  /**
   * `internal` also gives targets the team keeps to itself. Default: `shared`, which is all a
   * client (ADR 0060) ever gets.
   */
  reader?: TargetReader;
}

/** Where a number comes from. Numbers from two sources are never added (ADR 0042). */
export interface MetricSource {
  /**
   * The provider (`meta-ads`), whose accounts, stores or properties count as one source, or for a
   * sheet's or file's column its connection's id.
   */
  key: string;
  /** As people read it: "Meta Ads", or the sheet's own name. */
  name: string;
}

export interface BrandTarget {
  targetId: string;
  engagementId: string;
  /** The metric and its engagement's name: "Revenue · Shopify, Q1". */
  label: string;
  metric: string;
  /**
   * What it reads: one source, or several for a custom metric, a target on efforts across
   * platforms, or one unmeasured for reading several. Empty when the brand has none for it.
   */
  sources: MetricSource[];
  unit: MetricUnit;
  rule: TargetSummary["rule"];
  period: TargetSummary["period"];
  visibility: TargetSummary["visibility"];
  isPrimary: boolean;
  /** The value it's judged on, in the brand's currency for an amount. */
  target: string;
  /** The value so far. Null is no data, unless `missingRates` says otherwise. */
  actual: string | null;
  /** Set when `actual` is null for want of these FX rates into the brand's currency. */
  missingRates?: MissingRate[];
  /** Null when it can't be judged: `unmeasured` says why. */
  status: TargetStatus | null;
  /**
   * The value so far over what a straight line to the target expects by then: 1 is on pace. Null
   * where the brand page has no pace: a rate, a level, a run with no end, or no data.
   */
  pace: number | null;
  /** The last day `actual` covers. Null before one has finished, or when it can't be judged. */
  measuredThrough: string | null;
  /** The last day of the period it's judged over. Null for a run with no end. */
  endsOn: string | null;
  unmeasured?: Extract<ProgressView, { kind: "unmeasured" }>["reason"];
}

export interface BrandGoals {
  brandId: string;
  ok: true;
  currency: string;
  targets: BrandTarget[];
}

export interface BrandReaderDeps {
  /** The app role's database. */
  tenant: TenantDatabase;
  /** Told of an error nobody expected. Log its class only: a message can hold a query's values. */
  onError: (error: unknown) => void;
  now?: () => Date;
  /** For tests. */
  limits?: { atOnce?: number; statementMs?: number; callMs?: number };
}

/** Reads many brands for a plugin: one per plugin and process, so its bounds hold across calls. */
export class BrandReader {
  readonly #deps: BrandReaderDeps;
  readonly #gate: <T>(run: () => Promise<T>) => Promise<T>;

  constructor(deps: BrandReaderDeps) {
    this.#deps = deps;
    this.#gate = gate(deps.limits?.atOnce ?? BRANDS_AT_ONCE);
  }

  now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  /** One answer per brand the user can see, in the order asked. */
  async run(query: BrandsQuery): Promise<(BrandAnswer | BrandFailure)[]> {
    checkMetrics(query.metrics);
    checkRequest(query);
    const now = this.now();
    return this.each(query, (tx, brand) => brandAnswer(tx, brand, query, now));
  }

  /** Each brand's targets, as its own page shows them. */
  async goals(query: BrandsGoalsQuery): Promise<(BrandGoals | BrandFailure)[]> {
    checkRequest(query);
    const now = this.now();
    return this.each(query, async (tx, brand, role) => ({
      brandId: brand.id,
      ok: true as const,
      currency: brand.reportingCurrency,
      targets: await brandTargets(tx, brand, {
        range: query.range,
        reader: readerFor(role, query.reader),
        now,
      }),
    }));
  }

  /**
   * Runs `read` for each brand asked for that the user can see, a few at a time, each in its own
   * transaction. One brand's failure is its own answer. `brandIds` absent: every brand they see.
   */
  async each<T extends object>(
    scope: Omit<BrandsScope, "brandIds"> & { brandIds?: readonly string[] | undefined },
    read: (tx: ScopedTx, brand: BrandSummary, role: MembershipRole) => Promise<T>,
  ): Promise<(T | BrandFailure)[]> {
    const { workspaceId, userId } = scope;
    const until = Date.now() + (this.#deps.limits?.callMs ?? BRANDS_CALL_TIMEOUT_MS);
    const asked = scope.brandIds && brandIdsOf(scope.brandIds);
    if (!UUID.test(workspaceId) || !UUID.test(userId)) return [];
    const seen = await this.#member(workspaceId, userId, listBrands);
    if (!seen) return [];
    const ids = asked ? seenOf(asked, seen) : seen.map((b) => b.id);
    checkCount(ids.length);
    const answers = await Promise.all(
      ids.map((id) =>
        this.#gate(async (): Promise<T | BrandFailure | null> => {
          if (Date.now() >= until) return { brandId: id, ok: false, reason: "timed_out" };
          try {
            // Read again: they may have stopped seeing it, or it was archived, since the list.
            return await this.#member(workspaceId, userId, async (tx, role) => {
              const brand = await getBrand(tx, id);
              return brand && (await read(tx, brand, role));
            });
          } catch (error) {
            return this.#failure(id, error);
          }
        }),
      ),
    );
    return answers.filter((a) => a !== null);
  }

  /** In a member's transaction with a statement timeout; null when they aren't a member. */
  async #member<T>(
    workspaceId: string,
    userId: string,
    fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
  ): Promise<T | null> {
    const ms = this.#deps.limits?.statementMs ?? BRAND_STATEMENT_TIMEOUT_MS;
    try {
      const run = async (tx: ScopedTx, role: MembershipRole) => {
        await tx.execute(sql`select set_config('statement_timeout', ${String(ms)}, true)`);
        return fn(tx, role);
      };
      return await withMember(this.#deps.tenant, userId, workspaceId, run, { clients: "read" });
    } catch (error) {
      if (error instanceof NotAMemberError) return null;
      throw error;
    }
  }

  #failure(brandId: string, error: unknown): BrandFailure | null {
    if (error instanceof QueryError) {
      if (error.reason === "not_found") return null;
      return { brandId, ok: false, reason: "refused", message: error.message };
    }
    // query_canceled: the statement timeout.
    const timedOut = postgresError(error)?.code === "57014";
    if (!timedOut) this.#deps.onError(error);
    return { brandId, ok: false, reason: timedOut ? "timed_out" : "failed" };
  }
}

/** Runs at most `size` at a time, the rest in the order they came. */
function gate(size: number) {
  let free = size;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await run();
    } finally {
      // The slot passes straight to the next in line, so nobody arriving now takes it first.
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/** Each id once, lower case; one that isn't an id names no brand. */
export function brandIdsOf(ids: readonly string[]): string[] {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
  checkCount(unique.length);
  return unique.filter((id) => UUID.test(id));
}

/** The ids of `asked` among the brands seen, in the order asked. */
function seenOf(asked: readonly string[], seen: readonly BrandSummary[]): string[] {
  const visible = new Set(seen.map((b) => b.id));
  return asked.filter((id) => visible.has(id));
}

export function checkCount(brands: number): void {
  if (brands > MAX_BRANDS_PER_CALL) {
    throw new QueryError(
      `one call covers at most ${MAX_BRANDS_PER_CALL} brands: name fewer in brandIds`,
    );
  }
}

/** Every metric names one source or is a custom metric: Backcast never picks or adds sources. */
function checkMetrics(metrics: readonly string[]): void {
  for (const key of metrics) {
    const problem = isCustomMetricQueryKey(key) ? null : sourcedKeyProblem(key);
    if (problem) throw new QueryError(problem);
  }
}

/** The days, metrics and currency asked for, by the query API's own rules, before any read. */
export function checkRequest(query: {
  range: BrandDays;
  metrics?: readonly string[];
  compare?: Compare | undefined;
  currency?: string | undefined;
}): void {
  const checked = QueryRequest.safeParse({
    ...requestFor("00000000-0000-4000-8000-000000000000", query),
    metrics: query.metrics ?? ["spend@meta-ads"],
  });
  if (!checked.success) throw new QueryError(checked.error.issues[0]?.message ?? "bad query");
  if (query.currency !== undefined && !/^[A-Z]{3}$/.test(query.currency)) {
    throw new QueryError(`${query.currency} is not a currency code`);
  }
}

const requestFor = (
  brandId: string,
  query: { range: BrandDays; compare?: Compare | undefined },
) => ({
  brand_id: brandId,
  from: query.range.from,
  to: query.range.to,
  granularity: "total" as const,
  ...(query.compare ? { compare: query.compare } : {}),
});

async function brandAnswer(
  tx: ScopedTx,
  brand: BrandSummary,
  query: BrandsQuery,
  now: Date,
): Promise<BrandAnswer> {
  const metrics = [...query.metrics];
  const read = await brandMetrics(tx, brand.id, metrics, { ...query, now });
  const { meta } = read.response;
  return {
    brandId: brand.id,
    ok: true,
    currency: meta.currency,
    timeZone: meta.time_zone,
    completeThrough: meta.complete_through,
    metrics: read.metrics,
    warnings: meta.warnings,
    ...(meta.compare_range ? { compareRange: meta.compare_range } : {}),
    ...(meta.compare_warnings ? { compareWarnings: meta.compare_warnings } : {}),
  };
}

/** Some metrics of one brand over the days in total, read in one request as a page's module is. */
export async function brandMetrics(
  tx: ScopedTx,
  brandId: string,
  metrics: string[],
  query: {
    range: BrandDays;
    compare?: Compare | undefined;
    currency?: string | undefined;
    now: Date;
  },
) {
  const response = await runQuery(
    tx,
    { ...requestFor(brandId, query), metrics },
    { now: query.now, parts: true, ...(query.currency ? { currency: query.currency } : {}) },
  );
  const names = await loadTargetNames(tx, brandId, metrics);
  const { custom, picked } = await loadAggregations(tx, brandId, metrics);
  const row = response.rows[0];
  const before = response.compare_rows?.[0];
  return {
    response,
    metrics: metrics.map((key): BrandMetric => {
      const { label, unit, direction } = metricInfo(key, undefined, names);
      // From the comparison too: this period may have no complete day yet.
      const parts = row?.ratios?.[key];
      const past = before?.ratios?.[key];
      return {
        metric: key,
        label,
        unit,
        direction,
        additive: isCumulative(key, custom, picked),
        value: row?.values[key] ?? null,
        previous: before?.values[key] ?? null,
        ...(parts || past
          ? {
              parts: {
                numerator: parts?.numerator ?? null,
                denominator: parts?.denominator ?? null,
                ...(query.compare
                  ? {
                      previousNumerator: past?.numerator ?? null,
                      previousDenominator: past?.denominator ?? null,
                    }
                  : {}),
                additive: partsCumulative(key, custom, picked),
              },
            }
          : {}),
      };
    }),
  };
}

/** A brand's targets running in some days, with their pace, by the code its own page uses. */
export async function brandTargets(
  tx: ScopedTx,
  brand: BrandSummary,
  query: { range: BrandDays; reader?: TargetReader | undefined; now: Date },
): Promise<BrandTarget[]> {
  const { range, now } = query;
  const today = dayIn(brand.reportingTimeZone, now);
  const { engagements, progress, names } = await loadRunningTargets(tx, brand.id, range, {
    reader: query.reader ?? "shared",
    today,
    now,
  });
  const sources = await targetSources(
    tx,
    brand.id,
    engagements.flatMap((e) => e.targets),
    progress,
  );
  return engagements.flatMap(({ engagement, targets }) =>
    targets.flatMap((t): BrandTarget[] => {
      const view = progress.get(t.id);
      const { label, unit } = metricInfo(t.metricKey, undefined, names);
      const measured = view?.kind === "measured" ? view : null;
      const span =
        measured?.span ?? targetSpan(t.period, range.to < today ? range.to : today, engagement);
      const value = measured?.value ?? t.value;
      if (value === null) return [];
      const target: BrandTarget = {
        targetId: t.id,
        engagementId: engagement.id,
        label: `${label}, ${engagement.name}`,
        metric: t.metricKey,
        sources: sources.get(t.id) ?? [],
        unit,
        rule: t.rule,
        period: t.period,
        visibility: t.visibility,
        isPrimary: t.isPrimary,
        target: trimDecimal(value),
        actual: measured?.actual ?? null,
        ...(measured?.missingRates ? { missingRates: measured.missingRates } : {}),
        status: measured?.progress.status ?? null,
        pace: measured && paceOf(measured),
        measuredThrough: measured?.measured?.to ?? null,
        endsOn: span && !span.ongoing ? span.to : null,
        ...(view?.kind === "unmeasured" ? { unmeasured: view.reason } : {}),
      };
      return [target];
    }),
  );
}

/** The sources each target reads, by target, named. */
async function targetSources(
  tx: ScopedTx,
  brandId: string,
  targets: readonly TargetSummary[],
  progress: ReadonlyMap<string, ProgressView>,
): Promise<Map<string, MetricSource[]>> {
  const custom = targets.map((t) => t.metricKey).filter(isCustomMetricQueryKey);
  const read = custom.length > 0 ? await metricKeySources(tx, brandId, custom) : new Map();
  const keys = new Map<string, readonly string[]>();
  for (const t of targets) {
    const view = progress.get(t.id);
    const own = parseSourcedKey(t.metricKey)?.source;
    if (isCustomMetricQueryKey(t.metricKey)) keys.set(t.id, read.get(t.metricKey) ?? []);
    else if (own !== undefined) keys.set(t.id, [own]);
    // A key with no source, on efforts: the platforms its efforts' campaigns are on.
    else if (view?.kind === "measured" && view.parts) {
      keys.set(
        t.id,
        view.parts.flatMap((p) => parseSourcedKey(p.key)?.source ?? []),
      );
    } else if (view?.kind === "unmeasured" && view.reason === "source_required") {
      keys.set(t.id, view.sources);
    } else if (t.reads !== "efforts") {
      keys.set(
        t.id,
        await brandBareKeyReads(tx, brandId, t.metricKey, t.revenueScope ?? undefined),
      );
    }
  }
  const ids = [...new Set([...keys.values()].flat())].filter((k) => UUID.test(k));
  const sheets =
    ids.length === 0
      ? []
      : await tx
          .select({ id: connections.id, name: connections.name })
          .from(connections)
          .where(and(eq(connections.brandId, brandId), inArray(connections.id, ids)));
  const nameOf = (key: string) =>
    UUID.test(key)
      ? (sheets.find((s) => s.id === key.toLowerCase())?.name ?? "A sheet or file")
      : providerName(key);
  return new Map(
    [...keys].map(([id, own]) => [id, own.map((key) => ({ key, name: nameOf(key) }))]),
  );
}

/** The value so far over the one the brand page says is on pace; null where it says none. */
function paceOf(view: Extract<ProgressView, { kind: "measured" }>): number | null {
  const { expected } = view.progress;
  if (view.actual === null || expected === null || expected === 0) return null;
  return new Decimal(view.actual).div(expected).toNumber();
}
