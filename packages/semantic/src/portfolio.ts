/**
 * The Overview's headline for many brands (ADR 0062): a row per brand with the tiles its own page
 * leads with, read by the same requests from the same sources, and its running targets with their
 * pace. Side by side only: nothing here adds two brands or two sources (ADR 0042).
 */
import {
  listBrands,
  memberships,
  postgresError,
  type BrandSummary,
  type BusinessType,
  type ScopedTx,
} from "@backcast/db";
import type { TargetReader } from "@backcast/goals";
import { dashboardNumbers, isDataModule, sourceModule } from "@backcast/reporting";
import type Decimal from "decimal.js";
import { and, eq, sql } from "drizzle-orm";
import {
  brandIdsOf,
  brandMetrics,
  BrandReader,
  brandTargets,
  readerFor,
  checkCount,
  checkRequest,
  type BrandFailure,
  type BrandMetric,
  type BrandReaderDeps,
  type BrandsGoalsQuery,
  type BrandsQuery,
  type BrandTarget,
  type MetricSource,
} from "./across-brands.ts";
import type { Compare } from "./api.ts";
import type { MetricDirection, MetricUnit } from "./catalog.ts";
import { inOrder } from "./in-order.ts";
import { brandStarterSources } from "./overview-sources.ts";
import { addDays, dayIn, fxTable, QueryError, UUID } from "./query.ts";
import { providerName } from "./provider-names.ts";
import { parseSourcedKey } from "./sources.ts";
import type { MissingRate } from "./target-progress.ts";

export type PortfolioUnit = MetricUnit;

/**
 * One headline number. Tiles with the same `metric` and a different `source.key` are different
 * numbers and must never be added, within a brand or across brands (ADR 0042): two platforms can
 * each claim one sale. Group by both.
 */
export interface PortfolioTile {
  /**
   * The Overview's headline metrics a portfolio lines up. The Overview has no tile today for
   * `roas` and `cpl`, which divide one source by another (ADR 0042), or for `conversion_rate`, so
   * no row has one either.
   */
  metric: "spend" | "revenue" | "roas" | "orders" | "aov" | "leads" | "cpl" | "conversion_rate";
  /**
   * The one source it's read from. A metric with several is a tile for each, so `metric` and
   * `source.key` together are unique in a brand. All of a brand's accounts, stores or properties
   * of one provider are one source and one tile.
   */
  source: MetricSource;
  /** With its source: "Spend · Meta Ads". */
  label: string;
  unit: PortfolioUnit;
  /** Which way is good news. `neutral`, as for spend, when it depends on the brand. */
  direction: MetricDirection;
  /**
   * May be totaled across brands, with tiles of the same `metric` and `source.key` only, in one
   * currency.
   */
  additive: boolean;
  /** An exact decimal. Null is no data, unless the row's `problems` names it. */
  value: string | null;
  /** With `compare`. */
  previous: string | null;
  /** For a ratio: total one as the sum of numerators over the sum of denominators. */
  parts?: {
    numerator: string | null;
    denominator: string | null;
    previousNumerator?: string | null;
    previousDenominator?: string | null;
  };
}

export interface PortfolioTarget {
  targetId: string;
  /** The metric and its engagement's name: "Revenue · Shopify, Q1". */
  label: string;
  /** What it's set on: `spend@meta-ads`, or a custom metric's key. */
  metric: string;
  /**
   * What it reads: one source, or several for a custom metric or a target on efforts across
   * platforms. Empty when the brand has none for it. As with tiles, never add across sources.
   */
  sources: MetricSource[];
  unit: PortfolioUnit;
  target: string;
  /** Null is no data, unless the row's `problems` names the target. */
  actual: string | null;
  /**
   * The value so far over what's expected by then (1 is on track), as the brand page shows it.
   * Null where it shows none: a rate, a level, a run with no end, or no data.
   */
  pace: number | null;
  /** YYYY-MM-DD: the last day it's judged over, or of the days asked for in a run with no end. */
  endsOn: string;
}

/** One brand in a portfolio. A contract with hosts: it only gains fields. */
export interface PortfolioBrand {
  brandId: string;
  name: string;
  businessType: BusinessType;
  /** What amounts are in: `currency` when asked for, else the brand's own. */
  currency: string;
  tiles: PortfolioTile[];
  targets: PortfolioTarget[];
  /** What's missing for a reason other than no data. Empty when nothing is. */
  problems: PortfolioProblem[];
}

/**
 * Amounts with no exchange rate, so they're missing here though the brand has them. Never read
 * the values it names as no data.
 */
export interface PortfolioProblem {
  code: "missing_fx_rate";
  /** Each currency that had no rate, and the first such day. */
  rates: MissingRate[];
  /** The numbers that are null for it, by tile. */
  tiles: { metric: PortfolioTile["metric"]; source: string; field: "value" | "previous" }[];
  /** Targets with a null `actual` for it, or `leftOut` when the target itself couldn't convert. */
  targets: { targetId: string; label: string; leftOut: boolean }[];
}

/** A brand that couldn't be read, so it has no row. */
export type PortfolioFailure = Pick<BrandFailure, "brandId" | "reason">;

export interface PortfolioQuery {
  /** The member it's for: it has the brands they can see. */
  userId: string;
  /** Inclusive days, YYYY-MM-DD, each brand's in its own reporting time zone. */
  from: string;
  to: string;
  /** Default: every brand they see. Needed past `MAX_BRANDS_PER_CALL` brands. */
  brandIds?: readonly string[];
  compare?: Compare;
  /** The ISO 4217 code to answer amounts in. Default: each brand's own. */
  currency?: string;
  /**
   * `internal` also gives targets the team keeps to itself. Default: `shared`, which is all a
   * client (ADR 0060) ever gets.
   */
  reader?: TargetReader;
  /**
   * Told of each brand that couldn't be read, which is then left out. Without it, one rejects the
   * call (`PortfolioError`), so none goes missing in silence.
   */
  onFailed?: (failure: PortfolioFailure) => void;
}

/** A portfolio with brands that couldn't be read, and no `onFailed` to tell. */
export class PortfolioError extends Error {
  override readonly name = "PortfolioError";
  constructor(
    readonly brandIds: readonly string[],
    options?: ErrorOptions,
  ) {
    super(
      `${brandIds.length} ${brandIds.length === 1 ? "brand" : "brands"} couldn't be read`,
      options,
    );
  }
}

/** The Overview's metrics a tile can be, by catalog key. */
const TILE_METRICS: Readonly<Record<string, PortfolioTile["metric"]>> = {
  spend: "spend",
  revenue: "revenue",
  roas: "roas",
  orders: "orders",
  aov: "aov",
  leads: "leads",
  cost_per_lead: "cpl",
};

type BrandQuery = Omit<PortfolioQuery, "userId" | "brandIds" | "onFailed"> & { now: Date };

async function portfolioBrand(
  tx: ScopedTx,
  brand: BrandSummary,
  query: BrandQuery,
): Promise<PortfolioBrand> {
  const range = { from: query.from, to: query.to };
  const missing = new MissingRates();
  // The Dashboard's key numbers as its starter makes them for the brand's sources, each module
  // whole and in one request, as the page reads it: its values stop at the same day.
  const sources = await brandStarterSources(tx, brand.id);
  const numbers = dashboardNumbers(brand.businessType);
  const modules = isDataModule(numbers) ? sourceModule(numbers, sources) : [];
  const tiles = await inOrder(modules, async (module) => {
    const { response, metrics } = await brandMetrics(tx, brand.id, module.metrics, {
      ...query,
      range,
    });
    return metrics.flatMap((m) => {
      const tile = tileOf(m);
      if (!tile) return [];
      for (const [field, row, warnings] of [
        ["value", response.rows[0], response.meta.warnings],
        ["previous", response.compare_rows?.[0], response.meta.compare_warnings ?? []],
      ] as const) {
        if (!row?.unconverted?.includes(m.metric)) continue;
        missing.tiles.push({ metric: tile.metric, source: tile.source.key, field });
        for (const w of warnings) if (w.code === "missing_fx_rate") missing.rate(w);
      }
      return [tile];
    });
  });
  const targets = await brandTargets(tx, brand, { ...query, range });
  return {
    brandId: brand.id,
    name: brand.name,
    businessType: brand.businessType,
    currency: query.currency ?? brand.reportingCurrency,
    tiles: tiles.flat(),
    targets: await targetsIn(tx, brand, targets, query, missing),
    problems: missing.problems(),
  };
}

/** What a brand's row lacks for want of FX rates, as it's read. */
class MissingRates {
  readonly tiles: PortfolioProblem["tiles"] = [];
  readonly targets: PortfolioProblem["targets"] = [];
  readonly #first = new Map<string, string>();

  rate({ currency, date }: MissingRate): void {
    const seen = this.#first.get(currency);
    if (seen === undefined || date < seen) this.#first.set(currency, date);
  }

  problems(): PortfolioProblem[] {
    const { tiles, targets } = this;
    if (tiles.length === 0 && targets.length === 0) return [];
    const rates = [...this.#first].map(([currency, date]) => ({ currency, date }));
    return [{ code: "missing_fx_rate", rates, tiles, targets }];
  }
}

function tileOf(m: BrandMetric): PortfolioTile | null {
  const key = parseSourcedKey(m.metric);
  const metric = key && TILE_METRICS[key.metric];
  if (!metric) return null;
  const tile: PortfolioTile = {
    metric,
    source: { key: key.source, name: providerName(key.source) },
    label: m.label,
    unit: m.unit,
    direction: m.direction,
    additive: m.additive,
    value: m.value,
    previous: m.previous,
  };
  if (!m.parts) return tile;
  const { additive: _additive, ...parts } = m.parts;
  return { ...tile, parts };
}

/**
 * Targets in the currency asked for. A target is one amount set for a period, with no day of its
 * own to convert at, so it and its value so far take one rate, the last day measured's: the pace
 * stays the brand page's. One with no rate that day is left out, and said.
 */
async function targetsIn(
  tx: ScopedTx,
  brand: BrandSummary,
  targets: readonly BrandTarget[],
  query: BrandQuery,
  missing: MissingRates,
): Promise<PortfolioTarget[]> {
  const own = brand.reportingCurrency;
  const into = query.currency ?? own;
  const yesterday = addDays(dayIn(brand.reportingTimeZone, query.now), -1);
  const rates = new Map<string, Decimal | null>();
  const rateOn = async (day: string): Promise<Decimal | null> => {
    let rate = rates.get(day);
    if (rate === undefined) {
      rate = (await fxTable(tx, new Set([own]), into, day, day)).convert(day, own);
      rates.set(day, rate);
    }
    return rate;
  };
  const out: PortfolioTarget[] = [];
  for (const t of targets) {
    let { target, actual } = t;
    const { targetId, label } = t;
    if (t.missingRates) {
      for (const r of t.missingRates) missing.rate(r);
      missing.targets.push({ targetId, label, leftOut: false });
    }
    if (t.unit === "currency" && into !== own) {
      const day = t.measuredThrough ?? (query.to < yesterday ? query.to : yesterday);
      const rate = await rateOn(day);
      if (rate === null) {
        missing.rate({ currency: own, date: day });
        // Said once, even if its value so far had no rate either.
        const at = missing.targets.findIndex((x) => x.targetId === targetId);
        missing.targets.splice(at < 0 ? missing.targets.length : at, 1, {
          targetId,
          label,
          leftOut: true,
        });
        continue;
      }
      target = rate.times(target).toFixed();
      actual = actual === null ? null : rate.times(actual).toFixed();
    }
    out.push({
      targetId,
      label,
      metric: t.metric,
      sources: t.sources,
      unit: t.unit,
      target,
      actual,
      pace: t.pace,
      endsOn: t.endsOn ?? query.to,
    });
  }
  return out;
}

const checkQuery = (query: PortfolioQuery) =>
  checkRequest({
    range: { from: query.from, to: query.to },
    compare: query.compare,
    currency: query.currency,
  });

/**
 * A row per brand the user can see, by name, in the caller's transaction. It must be one opened with
 * `withMember` for that user, which holds it to their brands (ADR 0060): any other, `withWorkspace`'s
 * above all, reads every brand of the workspace, so it's refused with an error rather than
 * answered. For a client, open it with `clients: "read"`. Brands are read one after another, each under a savepoint, with the transaction's own
 * timeouts.
 */
export async function portfolioRows(
  tx: ScopedTx,
  query: PortfolioQuery & { now?: Date },
): Promise<PortfolioBrand[]> {
  checkQuery(query);
  const asked = query.brandIds && new Set(brandIdsOf(query.brandIds));
  if (!UUID.test(query.userId)) return [];
  const { rows: opened } = await tx.execute<{ member: string | null }>(
    sql`select app_member_id()::text as member`,
  );
  if (opened[0]?.member !== query.userId.toLowerCase()) {
    throw new Error("portfolioRows needs a transaction opened with withMember for that user");
  }
  const [member] = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, query.userId),
        // Named, as a transaction with app.user_id set also sees their other memberships.
        sql`${memberships.workspaceId} = nullif(current_setting('app.workspace_id', true), '')::uuid`,
      ),
    );
  if (!member) return [];
  const brands = (await listBrands(tx)).filter((b) => !asked || asked.has(b.id));
  checkCount(brands.length);
  const now = query.now ?? new Date();
  const reader = readerFor(member.role, query.reader);
  const rows: PortfolioBrand[] = [];
  for (const brand of brands) {
    try {
      rows.push(
        await tx.transaction((inner) => portfolioBrand(inner, brand, { ...query, reader, now })),
      );
    } catch (error) {
      if (!query.onFailed) throw new PortfolioError([brand.id], { cause: error });
      query.onFailed({ brandId: brand.id, reason: failureOf(error) });
    }
  }
  return rows;
}

const failureOf = (error: unknown): BrandFailure["reason"] =>
  error instanceof QueryError
    ? "refused"
    : postgresError(error)?.code === "57014"
      ? "timed_out"
      : "failed";

/** `portfolioRows` for a plugin: each brand in a member's transaction of its own, a few at once. */
async function portfolio(
  reader: BrandReader,
  query: PortfolioQuery & { workspaceId: string },
): Promise<PortfolioBrand[]> {
  checkQuery(query);
  const now = reader.now();
  const answers = await reader.each(query, (tx, brand, role) =>
    portfolioBrand(tx, brand, { ...query, reader: readerFor(role, query.reader), now }),
  );
  const failed = answers.flatMap((a) => ("ok" in a ? [a] : []));
  if (failed.length > 0 && !query.onFailed) {
    throw new PortfolioError(failed.map((f) => f.brandId));
  }
  for (const { brandId, reason } of failed) query.onFailed?.({ brandId, reason });
  return answers.flatMap((a) => ("ok" in a ? [] : [a]));
}

/** `core.query` and `core.goals` for one plugin (packages/plugin-api), in one process. */
export function brandServices(deps: BrandReaderDeps) {
  const reader = new BrandReader(deps);
  return {
    query: {
      run: (query: BrandsQuery) => reader.run(query),
      portfolio: (query: PortfolioQuery & { workspaceId: string }) => portfolio(reader, query),
    },
    goals: { progress: (query: BrandsGoalsQuery) => reader.goals(query) },
  };
}
