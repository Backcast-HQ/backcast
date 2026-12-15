/**
 * Blends in the semantic layer (ADR 0042, Decision 4): the only way two sources' numbers become
 * one, and only as a team built it. A blend is a sum of sourced inputs, or a ratio of two sums,
 * read through the same sourced query as its parts, so each part is converted to the brand's
 * currency per row and day first. Its value always comes with its parts.
 *
 * Behind the `sourced_metrics` flag (BACKCAST_SOURCED_METRICS), with sourced keys.
 */
import {
  BLEND_KEY_PREFIX,
  blendParts,
  isBlendKey,
  type BlendDefinition,
  type BlendPartRef,
  type MetricNode,
} from "@backcast/core";
import { queryCustomMetrics } from "./custom-metrics.ts";
import { brands, listBlends, type BlendRecord, type ScopedTx } from "@backcast/db";
import Decimal from "decimal.js";
import { eq } from "drizzle-orm";
import { AD_PROVIDERS } from "./bindings.ts";
import { isCustomMetricKey, isRate, metricDefinition, type MetricUnit } from "./catalog.ts";
import {
  cellKey,
  QueryError,
  SELF_CREDITED,
  UUID,
  type MetricQuery,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";
import {
  parseSourcedKey,
  querySourcedMetrics,
  sourcedKeyProblem,
  type SourcedResult,
} from "./sources.ts";

const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

/** The sums a definition adds: a sum's parts, or a ratio's numerator and denominator. */
function sums(def: BlendDefinition): { side: BlendPartRef["side"]; parts: readonly string[] }[] {
  if (def.kind === "calculated") {
    // Each run of additions in its steps, by the metrics it adds.
    const out: { side: "parts"; parts: string[] }[] = [];
    const added = (node: MetricNode): string[] =>
      node.kind === "metric"
        ? [node.key]
        : node.kind === "calculated" && node.op === "add"
          ? [...added(node.left), ...added(node.right)]
          : [];
    const walk = (node: MetricNode, inAdd: boolean): void => {
      if (node.kind === "calculated") {
        const isAdd = node.op === "add";
        if (isAdd && !inAdd) out.push({ side: "parts", parts: added(node) });
        walk(node.left, isAdd);
        walk(node.right, isAdd);
      } else if (node.kind === "filtered") walk(node.of, false);
    };
    walk(def.definition, false);
    return out;
  }
  return def.kind === "sum"
    ? [{ side: "parts", parts: def.parts }]
    : [
        { side: "numerator", parts: def.numerator },
        { side: "denominator", parts: def.denominator },
      ];
}

/** A part's unit: its catalog input's, or a count for custom data, which has no currency. */
function unitOf(part: string): MetricUnit | undefined {
  const parsed = parseSourcedKey(part);
  return parsed ? metricDefinition(parsed.metric)?.unit : undefined;
}

/**
 * Why a blend's definition can't be stored, or null when it can (ADR 0042): each part is a catalog
 * input (never a rate), or custom data, bound on its source; every part a sum adds has the same
 * unit, so custom data, which has no currency, only joins counts; and a workspace template, which
 * brands copy, has no part tied to one brand's connection. Pass it to the blend helpers of
 * `@backcast/db`, which store nothing it refuses.
 */
export function checkBlend(def: BlendDefinition, opts: { template: boolean }): string | null {
  // A calculated blend reads the brand's other metrics: `checkBlendDefinition` checks it on save.
  if (def.kind === "calculated") return null;
  for (const { key } of blendParts(def)) {
    const parsed = parseSourcedKey(key);
    if (!parsed) return `${key} names no source: a part is <metric>@<source>`;
    const metric = metricDefinition(parsed.metric);
    if (!metric) return `unknown metric ${parsed.metric}`;
    if (isRate(metric)) {
      return `${key} is a rate, and a blend's parts are inputs: make it a ratio of ${metric.numerator} and ${metric.denominator}`;
    }
    const problem = sourcedKeyProblem(key);
    if (problem) return problem;
    if (opts.template && UUID.test(parsed.source)) {
      return `${key} reads one brand's sheet or file, so a workspace template can't have it`;
    }
  }
  for (const { side, parts } of sums(def)) {
    const units = new Set(parts.map(unitOf));
    if (units.size < 2) continue;
    const custom = parts.find((p) => isCustomMetricKey(parseSourcedKey(p)?.metric ?? ""));
    if (custom) return `${custom} has no currency, so it only adds to counts`;
    const what = side === "parts" ? "A sum's parts" : `The ${side}'s parts`;
    return `${what} need one unit: ${parts.map((p) => `${p} is ${unitOf(p) ?? "unknown"}`).join(", ")}`;
  }
  return null;
}

/**
 * The platform a part credits itself on, when it's a platform's own claim of a conversion, a
 * lead or an attributed sale (ADR 0016, 0032): two platforms may claim the same one.
 */
function selfCredited(part: string): string | null {
  const parsed = parseSourcedKey(part);
  if (!parsed) return null;
  const { metric, source } = parsed;
  if (SELF_CREDITED.get(metric)?.has(source)) return source;
  return ["orders", "revenue"].includes(metric) && AD_PROVIDERS.includes(source) ? source : null;
}

/** The platforms whose self-credited values one of the blend's sums adds up: two or more overlap. */
export function blendOverlap(def: BlendDefinition): string[] {
  const out = new Set<string>();
  for (const { parts } of sums(def)) {
    const platforms = new Set(parts.flatMap((p) => selfCredited(p) ?? []));
    if (platforms.size > 1) for (const p of platforms) out.add(p);
  }
  return [...out].sort();
}

/** A blend's own key, without `blend.`. */
const ownKey = (key: string) => key.slice(BLEND_KEY_PREFIX.length);

export interface BlendedResult extends SourcedResult {
  /** Each blend asked for, in the request's order: archived ones too, which still answer. */
  blends: (BlendRecord & { metric: string })[];
}

/**
 * Answers sourced keys and blend keys (`blend.<key>`, ADR 0042). Each blend's parts are read with
 * the sourced keys, so each is one source converted to the brand's currency per row and day, and
 * every row carries them under `parts`. In each row:
 * - a sum adds the parts with data; a ratio divides the sum of its numerator's parts by its
 *   denominator's, times its multiplier: a ratio of sums over the period, never an average;
 * - a part with no rows is null among the parts, and the blend is null only when no part (of a
 *   sum, or of either side of a ratio) has data, or the denominator is zero;
 * - a part whose amounts had no FX rate makes the blend null (`missing_fx_rate`), never a partly
 *   converted sum, and so does a part that can't split by a dimension the query uses
 *   (`not_by_dimension` names both) or can't add up the row's period (`not_by_period`).
 * A sum of more than one platform's self-credited values warns `attribution_overlap`. Archived
 * blends answer too: archiving only hides them from pickers.
 */
export async function queryBlendedMetrics(
  tx: ScopedTx,
  query: MetricQuery,
): Promise<BlendedResult> {
  const keys = query.metrics.filter(isBlendKey);
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  const all = new Map(
    (await listBlends(tx, query.brandId, { archived: true })).map((b) => [b.key, b]),
  );
  if (keys.some((k) => !all.has(ownKey(k)))) {
    // No such brand here is not_found, as for any other query.
    const [brand] = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(eq(brands.id, query.brandId));
    if (!brand) throw new QueryError(`brand ${query.brandId} not found`, "not_found");
  }
  const blends = keys.map((metric) => {
    const blend = all.get(ownKey(metric));
    if (!blend) throw new QueryError(`${metric} isn't one of the brand's blends`);
    const problem = checkBlend(blend.definition, { template: false });
    if (problem) throw new QueryError(`${metric} can't be answered: ${problem}`);
    return { ...blend, metric };
  });
  // A calculated blend (ADR 0044) reads any metric, custom ones included: the custom metric
  // query answers it, with its parts.
  if (blends.some((b) => b.definition.kind === "calculated")) {
    const { customMetrics: _none, ...answer } = await queryCustomMetrics(tx, query);
    return answer;
  }
  const asked = query.metrics.filter((k) => !isBlendKey(k));
  const parts = blends.flatMap((b) => blendParts(b.definition).map((p) => p.key));
  const read = [...new Set([...asked, ...parts])];
  const result = await querySourcedMetrics(tx, { ...query, metrics: read });

  // A part that can't answer for the query's dimensions or periods: where it's null, so is the blend.
  const unanswerable = new Map<string, QueryWarning>();
  for (const w of result.warnings) {
    if (
      (w.code === "not_by_dimension" || w.code === "not_by_period") &&
      !unanswerable.has(w.metric)
    )
      unanswerable.set(w.metric, w);
  }
  const warnings = [...result.warnings];
  const warned = new Set<string>();
  const rows = result.rows.map((row) => {
    const out: PeriodRow = {
      from: row.from,
      to: row.to,
      ...(row.dimensions ? { dimensions: row.dimensions } : {}),
      values: {},
      parts: {},
    };
    for (const key of query.metrics) {
      const blend = blends.find((b) => b.metric === key);
      if (!blend) {
        out.values[key] = row.values[key] ?? null;
        continue;
      }
      const own: Record<string, string | null> = {};
      for (const p of blendParts(blend.definition)) own[p.key] = row.values[p.key] ?? null;
      (out.parts as Record<string, Record<string, string | null>>)[key] = own;
      // A part that's null for want of a rate, a dimension or a period nulls the whole blend.
      const blocked = Object.keys(own).find(
        (p) =>
          own[p] === null &&
          (result.unconverted?.has(cellKey(row, p)) === true || unanswerable.has(p)),
      );
      if (blocked) {
        const w = unanswerable.get(blocked);
        if (w && (w.code === "not_by_dimension" || w.code === "not_by_period")) {
          const id = `${key}\u0000${blocked}`;
          if (!warned.has(id)) {
            warned.add(id);
            warnings.push({ ...w, metric: key, input: blocked });
          }
        }
        out.values[key] = null;
        continue;
      }
      out.values[key] = blendValue(blend.definition, own);
    }
    return out;
  });
  for (const blend of blends) {
    const providers = blendOverlap(blend.definition);
    if (providers.length > 1) {
      warnings.push({ code: "attribution_overlap", metric: blend.metric, providers });
    }
  }
  return { ...result, rows, warnings, blends };
}

/** A sum of the parts with data; null when none has any. */
function sumOf(parts: readonly string[], values: Record<string, string | null>): Decimal | null {
  let total: Decimal | null = null;
  for (const p of parts) {
    const v = values[p];
    if (v !== null && v !== undefined) total = (total ?? new D(0)).plus(v);
  }
  return total;
}

/** A blend's value in one row, from its parts' values there. */
export function blendValue(
  def: BlendDefinition,
  values: Record<string, string | null>,
): string | null {
  if (def.kind === "sum") return sumOf(def.parts, values)?.toFixed() ?? null;
  // A calculated blend is answered by `queryCustomMetrics`, never from its parts alone.
  if (def.kind === "calculated") return null;
  const numerator = sumOf(def.numerator, values);
  const denominator = sumOf(def.denominator, values);
  if (numerator === null || denominator === null || denominator.isZero()) return null;
  return numerator.div(denominator).times(def.multiplier).toFixed();
}
