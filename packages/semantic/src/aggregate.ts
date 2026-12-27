import Decimal from "decimal.js";
import {
  baseInput,
  getMetric,
  isRate,
  partKey,
  type MetricDefinition,
  type RateMetric,
} from "./catalog.ts";

const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

/** One day of input values for one subject. Amounts are decimal strings, never floats. */
export interface DailyValues {
  date: string; // YYYY-MM-DD
  values: Readonly<Record<string, string | null | undefined>>;
}

/** What a ratio divides, as exact decimals: null for a part with no data, or no FX rate. */
export interface RatioParts {
  numerator: string | null;
  denominator: string | null;
}

function present(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value !== "";
}

/** Sum of an input over the days. Null when no day has a value: no rows means no data, not zero. */
function sum(key: string, days: readonly DailyValues[]): Decimal | null {
  let total: Decimal | null = null;
  for (const day of days) {
    const v = day.values[key];
    if (present(v)) total = (total ?? new D(0)).plus(new D(v));
  }
  return total;
}

function latest(key: string, days: readonly DailyValues[]): Decimal | null {
  let best: { date: string; value: string } | null = null;
  for (const day of days) {
    const v = day.values[key];
    if (present(v) && (best === null || day.date > best.date)) best = { date: day.date, value: v };
  }
  return best ? new D(best.value) : null;
}

/**
 * A metric's value over a period, as an exact decimal string, or null when there is no data or a
 * rate's denominator is zero. Rates are a ratio of sums: the numerator and denominator are each
 * summed over the period first, then divided. A distinct input (customers) can't be summed from
 * daily counts: the caller passes the period's own count on one day, as queryMetrics does. Nor a
 * cumulative input (a running total): the caller passes its total to the period's last day on one
 * day, as queryMetrics does, and it's summed like any other.
 */
export function aggregate(
  metricOrKey: MetricDefinition | string,
  days: readonly DailyValues[],
): string | null {
  const metric = typeof metricOrKey === "string" ? getMetric(metricOrKey) : metricOrKey;
  if (!metric) throw new Error(`Unknown metric: ${String(metricOrKey)}`);

  if (!isRate(metric)) {
    const value = metric.aggregation === "last" ? latest(metric.key, days) : sum(metric.key, days);
    return value?.toString() ?? null;
  }
  const numerator = aggregateInput(partKey(metric, "numerator"), days);
  const denominator = aggregateInput(partKey(metric, "denominator"), days);
  if (numerator === null || denominator === null || denominator.isZero()) return null;
  return numerator.div(denominator).times(metric.multiplier).toString();
}

/**
 * A rate's two parts over a period, each aggregated as `aggregate` divides them: the rate is the
 * numerator over the denominator, times its multiplier. Null for a part with no data.
 */
export function rateParts(metric: RateMetric, days: readonly DailyValues[]): RatioParts {
  const part = (name: "numerator" | "denominator") =>
    aggregateInput(partKey(metric, name), days)?.toFixed() ?? null;
  return { numerator: part("numerator"), denominator: part("denominator") };
}

function aggregateInput(key: string, days: readonly DailyValues[]): Decimal | null {
  const metric = getMetric(baseInput(key));
  if (!metric || isRate(metric)) throw new Error(`Rate parts must be inputs: ${key}`);
  return metric.aggregation === "last" ? latest(key, days) : sum(key, days);
}
