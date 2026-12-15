/**
 * Custom metrics in the semantic layer (ADR 0044, Decision 9): a team's own metric, built by
 * filtering and calculating any metric (a source's own, a sheet's column, a blend, another custom
 * metric), to any depth, and answered exactly as a connector's metric is.
 *
 * - **Checked on save** (`checkCustomMetric`): everything it reads exists, isn't archived and has a
 *   source the brand has; it never reads itself, directly or through others; units agree where
 *   they add; a rate is never added to anything; a number only multiplies or divides; a filter names
 *   conditions for each source it reads. Its one source is what it's asked for by,
 *   `metric.<key>@<source>`. One that reads more than one source is a blend (ADR 0042).
 * - **Answered** (`queryCustomMetrics`): each tree is unfolded down to sourced keys, a filter's
 *   conditions carried down to the keys of each source. Every sourced key is read once per set of
 *   conditions through the sourced query, so it's summed (amounts converted per row and day) over
 *   each period and group first; then each calculation is done once per period and group. A ratio
 *   is a ratio of sums, never an average of daily ratios, and a rate used as a side is its own
 *   ratio of sums over the same period. Distinct counts are read at the period asked, never summed.
 *
 * Behind the `custom_metrics` flag (BACKCAST_CUSTOM_METRICS), with sourced keys (ADR 0042).
 */
import {
  BLEND_KEY_PREFIX,
  blendParts,
  blendSources,
  CUSTOM_METRIC_KEY_PREFIX,
  isBlendKey,
  isCustomMetricQueryKey,
  metricRefs,
  parseCustomMetricQueryKey,
  type BlendDefinition,
  type Calculation,
  type MetricNode,
} from "@backcast/core";
import { conditionsOf } from "@backcast/core/fields";
import {
  brands,
  connections,
  listBlends,
  listCustomMetrics,
  type BlendRecord,
  type CustomMetricCandidate,
  type CustomMetricRecord,
  type ScopedTx,
} from "@backcast/db";
import Decimal from "decimal.js";
import { eq } from "drizzle-orm";
import { blendOverlap, checkBlend } from "./blends.ts";
import { isRate, metricDefinition, type MetricUnit } from "./catalog.ts";
import {
  cellKey,
  QueryError,
  UUID,
  WHERE_KEY,
  type MetricQuery,
  type PeriodRow,
  type QueryWarning,
  type RowCondition,
} from "./query.ts";
import {
  mergedLookups,
  parseSourcedKey,
  querySourcedMetrics,
  sourcedKeyProblem,
  type SourcedResult,
  type SourceRead,
} from "./sources.ts";

const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

/** A brand's custom metrics and blends by their own keys, archived ones included. */
interface Definitions {
  metrics: ReadonlyMap<string, CustomMetricRecord>;
  blends: ReadonlyMap<string, BlendRecord>;
}

async function definitions(tx: ScopedTx, brandId: string | null): Promise<Definitions> {
  const [metrics, blends] = await Promise.all([
    listCustomMetrics(tx, brandId, { archived: true }),
    listBlends(tx, brandId, { archived: true }),
  ]);
  return {
    metrics: new Map(metrics.map((m) => [m.key, m])),
    blends: new Map(blends.map((b) => [b.key, b])),
  };
}

/** Why a definition can't be stored, said once, where it's found. */
class Refused extends Error {}

/** What a node of a tree is: its unit (null when the team chooses it), whether it's a rate, its sources. */
interface Shape {
  /** Null for a product or quotient of two metrics, or a blend's ratio, whose unit is chosen. */
  unit: MetricUnit | null;
  /** A ratio: never added to or subtracted from anything. */
  rate: boolean;
  /** A number, which only multiplies or divides. */
  number: boolean;
  /** Sorted, each once. */
  sources: string[];
}

const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])].sort();

/** A metric key as a person reads it in a refusal. */
const named = (node: MetricNode): string =>
  node.kind === "metric" ? node.key : node.kind === "number" ? String(node.value) : "that";

/**
 * Works out what each node of a tree is, refusing what can't be (`Refused`). Custom metrics it
 * reads are worked out through their own definitions, so a loop is found however deep it is.
 * `stack`: the custom metrics being worked out, outermost first, by own key.
 */
function shaper(defs: Definitions) {
  const done = new Map<string, Shape>();

  function ofKey(key: string, stack: readonly string[]): Shape {
    const custom = parseCustomMetricQueryKey(key);
    if (custom) {
      const at = stack.indexOf(custom.key);
      if (at !== -1) {
        const loop = [...stack.slice(at), custom.key].map((k) => `${CUSTOM_METRIC_KEY_PREFIX}${k}`);
        throw new Refused(`This would read itself: ${loop.join(" reads ")}`);
      }
      const metric = defs.metrics.get(custom.key);
      if (!metric || metric.source !== custom.source) {
        throw new Refused(`${key} isn't one of the brand's custom metrics`);
      }
      const seen = done.get(key);
      if (seen) return seen;
      const inner = ofNode(metric.definition, [...stack, custom.key]);
      const shape = { ...inner, unit: metric.unit, sources: [metric.source] };
      done.set(key, shape);
      return shape;
    }
    if (isBlendKey(key)) {
      const blend = defs.blends.get(key.slice(BLEND_KEY_PREFIX.length));
      if (!blend) throw new Refused(`${key} isn't one of the brand's blends`);
      const problem = checkBlend(blend.definition, { template: blend.brandId === null });
      if (problem) throw new Refused(`${key} can't be read: ${problem}`);
      return blendShape(blend.definition);
    }
    const problem = sourcedKeyProblem(key);
    if (problem) throw new Refused(problem);
    const { metric, source } = parseSourcedKey(key) as { metric: string; source: string };
    const definition = metricDefinition(metric);
    if (!definition) throw new Refused(`unknown metric ${metric}`);
    return { unit: definition.unit, rate: isRate(definition), number: false, sources: [source] };
  }

  function ofNode(node: MetricNode, stack: readonly string[]): Shape {
    switch (node.kind) {
      case "metric":
        return ofKey(node.key, stack);
      case "number":
        return { unit: null, rate: false, number: true, sources: [] };
      case "filtered": {
        const of = ofNode(node.of, stack);
        for (const { source } of node.where) {
          if (!of.sources.includes(source)) {
            throw new Refused(
              `The conditions for ${source} filter nothing: what's filtered reads ${of.sources.join(" and ")}`,
            );
          }
        }
        const missing = of.sources.find((s) => !node.where.some((w) => w.source === s));
        if (missing) {
          throw new Refused(
            `Add the conditions for ${missing}: a filter says what it keeps of each source it reads`,
          );
        }
        return of;
      }
      case "calculated":
        return calculated(node.op, node.left, node.right, stack);
    }
  }

  function calculated(
    op: Calculation,
    left: MetricNode,
    right: MetricNode,
    stack: readonly string[],
  ): Shape {
    const [l, r] = [ofNode(left, stack), ofNode(right, stack)];
    const sources = union(l.sources, r.sources);
    if (l.number && r.number) throw new Refused("Calculate with at least one metric");
    if (op === "add" || op === "subtract") {
      const word = op === "add" ? "added to" : "subtracted from";
      const number = l.number ? left : r.number ? right : null;
      if (number) {
        throw new Refused(
          `A number only multiplies or divides: ${named(number)} can't be ${word} a metric, or it would count once per period`,
        );
      }
      const rate = l.rate ? left : r.rate ? right : null;
      if (rate) {
        throw new Refused(
          `${named(rate)} is a rate, and a rate is never ${word} anything: divide its parts instead`,
        );
      }
      if (l.unit === null || l.unit !== r.unit) {
        throw new Refused(
          `What's ${op === "add" ? "added" : "subtracted"} needs one unit: ${named(left)} is ${l.unit ?? "a calculated number"}, ${named(right)} is ${r.unit ?? "a calculated number"}`,
        );
      }
      return { unit: l.unit, rate: false, number: false, sources };
    }
    if (op === "divide" && right.kind === "number" && right.value === 0) {
      throw new Refused("Can't divide by 0");
    }
    // Times or divided by a number keeps what the metric is; two metrics make a new ratio.
    if (r.number) return { ...l, sources };
    if (l.number)
      return op === "multiply"
        ? { ...r, sources }
        : { unit: null, rate: true, number: false, sources };
    return { unit: null, rate: true, number: false, sources };
  }

  return { ofKey, ofNode };
}

/** A blend's shape: a sum is its parts' unit; a ratio is a rate whose unit is the team's. */
function blendShape(def: BlendDefinition): Shape {
  const sources = blendSources(def);
  if (def.kind === "ratio") return { unit: null, rate: true, number: false, sources };
  const first = parseSourcedKey(def.parts[0] ?? "");
  const unit = first ? (metricDefinition(first.metric)?.unit ?? null) : null;
  return { unit, rate: false, number: false, sources };
}

/**
 * Why a custom metric can't be stored, or the one source it reads (ADR 0044, Decision 9). Pass it
 * to the custom metric helpers of `@backcast/db`, which store nothing it refuses. For a brand's
 * metric, everything it reads directly must be live (not archived) and of a source the brand has a
 * connection of; a workspace template reads the templates' metrics and blends, and no one brand's
 * connection. The unit of a sum, a difference or a filter is what it adds up; the unit of a product
 * or quotient is the team's choice.
 */
export async function checkCustomMetric(
  tx: ScopedTx,
  candidate: CustomMetricCandidate,
): Promise<{ source: string } | { problem: string }> {
  const defs = await definitions(tx, candidate.brandId);
  const { ofNode } = shaper(defs);
  let shape: Shape;
  try {
    shape = ofNode(candidate.definition, [candidate.key]);
  } catch (e) {
    if (e instanceof Refused) return { problem: e.message };
    throw e;
  }
  const [source, ...more] = shape.sources;
  if (source === undefined) return { problem: "Read at least one metric" };
  if (more.length > 0) {
    return {
      problem: `This reads ${shape.sources.join(" and ")}, so it's a blend: Backcast never adds sources on its own, so a metric of more than one source is saved as a blend (ADR 0042)`,
    };
  }
  const root = candidate.definition;
  const chosen = root.kind === "calculated" && (root.op === "multiply" || root.op === "divide");
  if (!chosen && shape.unit !== null && shape.unit !== candidate.unit) {
    return { problem: `This adds up ${shape.unit}, so its unit is ${shape.unit}` };
  }
  for (const key of metricRefs(root)) {
    const custom = parseCustomMetricQueryKey(key);
    if (custom && defs.metrics.get(custom.key)?.archivedAt) {
      return { problem: `${key} is archived: restore it to build on it` };
    }
    if (isBlendKey(key) && defs.blends.get(key.slice(BLEND_KEY_PREFIX.length))?.archivedAt) {
      return { problem: `${key} is archived: restore it to build on it` };
    }
  }
  if (candidate.brandId === null) {
    if (UUID.test(source)) {
      return {
        problem: "This reads one brand's sheet or file, so a workspace template can't have it",
      };
    }
    return { source };
  }
  const own = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(eq(connections.brandId, candidate.brandId));
  const has = own.some((c) =>
    UUID.test(source) ? c.id.toLowerCase() === source.toLowerCase() : c.provider === source,
  );
  if (!has)
    return { problem: `The brand has no ${source} connection, so nothing would answer this` };
  return { source };
}

// ---------------------------------------------------------------------------------------------
// Answering

/** One node of a tree, unfolded: a sourced key read under conditions, a number, or a calculation. */
type Expr =
  | { t: "leaf"; key: string; context: string }
  | { t: "number"; value: Decimal }
  | { t: "op"; op: Calculation; left: Expr; right: Expr };

/** The conditions a filter carries down, by source. */
type Conditions = ReadonlyMap<string, readonly RowCondition[]>;

/** A value that can't be given, for want of a rate, a dimension or a period: nulls what reads it. */
const BLOCKED = Symbol("blocked");
type Value = Decimal | null | typeof BLOCKED;

export interface CustomMetricResult extends SourcedResult {
  /** Each blend asked for, in the request's order: archived ones too, which still answer. */
  blends: (BlendRecord & { metric: string })[];
  /** Each custom metric asked for, in the request's order: archived ones too. */
  customMetrics: CustomMetricRecord[];
}

/**
 * Answers custom metric keys (`metric.<key>@<source>`) beside sourced keys and blend keys. In each
 * row, per period and group:
 * - each sourced key the trees read is its sum over the period (a rate its ratio of sums), read
 *   under the conditions of the filters above it; a key under no filter is read once for all;
 * - a sum adds the sides with data, and is null only when neither has any; a difference, product
 *   or quotient is null when a side is, and a quotient when it divides by zero;
 * - a value null for want of an FX rate, or because what it reads can't split by the query's
 *   dimension or add up its period, nulls everything that reads it (`missing_fx_rate`,
 *   `not_by_dimension`, `not_by_period` name the asked key and the key it read).
 * A custom metric reads one source, so it's never a blend; blends asked beside it answer as
 * `queryBlendedMetrics` does, with their parts. Archived metrics answer too.
 */
export async function queryCustomMetrics(
  tx: ScopedTx,
  query: MetricQuery,
): Promise<CustomMetricResult> {
  if (!UUID.test(query.brandId)) throw new QueryError(`${query.brandId} is not a brand id`);
  const defs = await definitions(tx, query.brandId);
  const known = (key: string) =>
    isCustomMetricQueryKey(key)
      ? defs.metrics.has(parseCustomMetricQueryKey(key)?.key ?? "")
      : isBlendKey(key)
        ? defs.blends.has(key.slice(BLEND_KEY_PREFIX.length))
        : true;
  if (query.metrics.some((k) => !known(k))) {
    // No such brand here is not_found, as for any other query.
    const [brand] = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(eq(brands.id, query.brandId));
    if (!brand) throw new QueryError(`brand ${query.brandId} not found`, "not_found");
  }

  // Unfold every asked key, once per key and set of conditions.
  const contexts = new Map<string, readonly RowCondition[]>([["[]", []]]);
  const reads = new Map<string, Set<string>>(); // context -> sourced keys
  const unfolded = new Map<string, Expr>();
  const leavesOf = new Map<string, Set<string>>(); // asked key -> `${context}\u0000${leaf}`
  const contextOf = (conditions: readonly RowCondition[]) => {
    const id = JSON.stringify(conditions);
    if (!contexts.has(id)) contexts.set(id, conditions);
    return id;
  };
  const conditionsId = (c: Conditions) =>
    JSON.stringify([...c].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

  function unfoldKey(key: string, c: Conditions, stack: readonly string[], asked: string): Expr {
    const memo = `${key}\u0000${conditionsId(c)}`;
    const custom = parseCustomMetricQueryKey(key);
    if (custom) {
      const metric = defs.metrics.get(custom.key);
      if (!metric || metric.source !== custom.source) {
        throw new QueryError(`${key} isn't one of the brand's custom metrics`);
      }
      if (stack.includes(key)) throw new QueryError(`${key} reads itself`);
      const seen = unfolded.get(memo);
      if (seen) {
        collect(seen, asked);
        return seen;
      }
      const expr = unfoldNode(metric.definition, c, [...stack, key], asked);
      unfolded.set(memo, expr);
      return expr;
    }
    if (isBlendKey(key)) {
      const blend = defs.blends.get(key.slice(BLEND_KEY_PREFIX.length));
      if (!blend) throw new QueryError(`${key} isn't one of the brand's blends`);
      const problem = checkBlend(blend.definition, { template: false });
      if (problem) throw new QueryError(`${key} can't be answered: ${problem}`);
      const sum = (parts: readonly string[]): Expr =>
        parts
          .map((p) => unfoldKey(p, c, stack, asked))
          .reduce((left, right) => ({ t: "op", op: "add", left, right }));
      const def = blend.definition;
      if (def.kind === "sum") return sum(def.parts);
      return {
        t: "op",
        op: "multiply",
        left: { t: "op", op: "divide", left: sum(def.numerator), right: sum(def.denominator) },
        right: { t: "number", value: new D(def.multiplier) },
      };
    }
    const problem = sourcedKeyProblem(key);
    if (problem) throw new QueryError(problem);
    const { source } = parseSourcedKey(key) as { source: string };
    const context = contextOf(c.get(source) ?? []);
    reads.set(context, (reads.get(context) ?? new Set()).add(key));
    leavesOf.set(asked, (leavesOf.get(asked) ?? new Set()).add(`${context}\u0000${key}`));
    return { t: "leaf", key, context };
  }

  function unfoldNode(
    node: MetricNode,
    c: Conditions,
    stack: readonly string[],
    asked: string,
  ): Expr {
    switch (node.kind) {
      case "metric":
        return unfoldKey(node.key, c, stack, asked);
      case "number":
        return { t: "number", value: new D(node.value) };
      case "calculated":
        return {
          t: "op",
          op: node.op,
          left: unfoldNode(node.left, c, stack, asked),
          right: unfoldNode(node.right, c, stack, asked),
        };
      case "filtered": {
        const inner = new Map(c);
        for (const w of node.where) {
          inner.set(w.source, [...(c.get(w.source) ?? []), { match: w.match, when: w.when }]);
        }
        return unfoldNode(node.of, inner, stack, asked);
      }
    }
  }

  /** Records the leaves a memoized expression reads for another asked key too. */
  function collect(expr: Expr, asked: string): void {
    if (expr.t === "leaf") {
      leavesOf.set(
        asked,
        (leavesOf.get(asked) ?? new Set()).add(`${expr.context}\u0000${expr.key}`),
      );
    } else if (expr.t === "op") {
      collect(expr.left, asked);
      collect(expr.right, asked);
    }
  }

  const asked = new Map<string, Expr>();
  for (const key of query.metrics) asked.set(key, unfoldKey(key, new Map(), [], key));
  const blends = query.metrics.filter(isBlendKey).map((metric) => ({
    ...(defs.blends.get(metric.slice(BLEND_KEY_PREFIX.length)) as BlendRecord),
    metric,
  }));
  const customMetrics = query.metrics
    .filter(isCustomMetricQueryKey)
    .map((k) => defs.metrics.get(parseCustomMetricQueryKey(k)?.key ?? "") as CustomMetricRecord);

  // Read each set of conditions' keys, all stopping at the same complete day.
  const ids = [...reads.keys()];
  const sub = (id: string, extra: Partial<MetricQuery> = {}): MetricQuery => {
    const where = contexts.get(id) ?? [];
    return {
      ...query,
      metrics: [...(reads.get(id) ?? [])],
      ...(where.length > 0 ? { where } : {}),
      ...extra,
    };
  };
  let results = await Promise.all(ids.map((id) => querySourcedMetrics(tx, sub(id))));
  const through = results.reduce(
    (min, r) => (r.completeThrough < min ? r.completeThrough : min),
    query.to,
  );
  const periodsThrough = query.periods
    ?.filter((p) => p.from <= through)
    .map((p) => ({ from: p.from, to: p.to < through ? p.to : through }));
  if (through >= query.from) {
    results = await Promise.all(
      results.map((r, i) =>
        r.completeThrough <= through
          ? r
          : querySourcedMetrics(
              tx,
              sub(ids[i] as string, {
                to: through,
                ...(periodsThrough ? { periods: periodsThrough } : {}),
              }),
            ),
      ),
    );
  }
  const shape = results.find((r) => r.completeThrough === through) ?? results[0];
  if (!shape) throw new QueryError("ask for at least one metric");
  // Grouped, every set of conditions answers every group any has: a group a filter kept no rows of
  // gets 0 on the days its source reported, as in its own range, not null.
  if (query.groupBy !== undefined && results.length > 1 && through >= query.from) {
    const key = query.groupBy;
    const groups = groupsOf(
      results.flatMap((r) => r.rows),
      key,
    );
    results = await Promise.all(
      results.map((r, i) =>
        groupsOf(r.rows, key).length === groups.length
          ? r
          : querySourcedMetrics(
              tx,
              sub(ids[i] as string, { to: through, periods: shape.periods, groups }),
            ),
      ),
    );
  }

  // Each value by context, period, group and key.
  const byContext = new Map(
    ids.map((id, i) => {
      const result = results[i] as SourcedResult;
      const rows = new Map(result.rows.map((row) => [rowId(row), row]));
      const unanswerable = new Set(
        result.warnings.flatMap((w) =>
          w.code === "not_by_dimension" || w.code === "not_by_period" ? [w.metric] : [],
        ),
      );
      return [id, { result, rows, unanswerable }] as const;
    }),
  );
  const valueOf = (leaf: { key: string; context: string }, id: string): Value => {
    const read = byContext.get(leaf.context);
    const row = read?.rows.get(id);
    const value = row?.values[leaf.key] ?? null;
    if (value !== null) return new D(value);
    if (read?.unanswerable.has(leaf.key)) return BLOCKED;
    if (row && read?.result.unconverted?.has(cellKey(row, leaf.key))) return BLOCKED;
    return null;
  };

  // Every period's groups, in order, from every set of conditions.
  const out: PeriodRow[] = [];
  for (const period of through >= query.from ? shape.periods : []) {
    const rows = results.flatMap((r) =>
      r.rows.filter((x) => x.from === period.from && x.to === period.to),
    );
    const seen = new Map<string, PeriodRow>();
    for (const row of rows) if (!seen.has(rowId(row))) seen.set(rowId(row), row);
    const ordered = [...seen.values()].sort((a, b) => byGroup(a, b, query.groupBy));
    for (const row of ordered) {
      const id = rowId(row);
      const memo = new Map<Expr, Value>();
      const evaluate = (e: Expr): Value => {
        const cached = memo.get(e);
        if (cached !== undefined) return cached;
        const v =
          e.t === "leaf"
            ? valueOf(e, id)
            : e.t === "number"
              ? e.value
              : calculate(e.op, evaluate(e.left), evaluate(e.right));
        memo.set(e, v);
        return v;
      };
      const line: PeriodRow = {
        from: row.from,
        to: row.to,
        ...(row.dimensions ? { dimensions: row.dimensions } : {}),
        values: {},
      };
      for (const [key, expr] of asked) {
        const v = evaluate(expr);
        line.values[key] = v === null || v === BLOCKED ? null : v.toFixed();
      }
      if (blends.length > 0) {
        line.parts = Object.fromEntries(
          blends.map((b) => [
            b.metric,
            Object.fromEntries(
              blendParts(b.definition).map((p) => {
                const v = valueOf({ key: p.key, context: "[]" }, id);
                return [p.key, v === null || v === BLOCKED ? null : v.toFixed()];
              }),
            ),
          ]),
        );
      }
      out.push(line);
    }
  }

  return {
    rows: out,
    periods: through >= query.from ? shape.periods : [],
    completeThrough: through,
    currency: shape.currency,
    timeZone: shape.timeZone,
    sources: mergedSources(results),
    warnings: warningsOf(),
    blends,
    customMetrics,
    ...lookupsOf(),
  };

  /** Each read's warnings, said of what was asked: a key a tree read names the asked key. */
  function warningsOf(): QueryWarning[] {
    const out: QueryWarning[] = [];
    const seen = new Set<string>();
    const add = (w: QueryWarning) => {
      const id = JSON.stringify(w);
      if (!seen.has(id)) {
        seen.add(id);
        out.push(w);
      }
    };
    const root = byContext.get("[]");
    const direct = new Set([
      ...query.metrics,
      ...blends.flatMap((b) => blendParts(b.definition).map((p) => p.key)),
    ]);
    for (const { result } of byContext.values()) {
      for (const w of result.warnings) if (!("metric" in w)) add(w);
    }
    for (const w of root?.result.warnings ?? []) {
      if ("metric" in w && direct.has(w.metric)) add(w);
    }
    for (const key of query.metrics) {
      if (!isCustomMetricQueryKey(key) && !isBlendKey(key)) continue;
      for (const leaf of leavesOf.get(key) ?? []) {
        const [context, read] = leaf.split("\u0000") as [string, string];
        const where = contexts.get(context) ?? [];
        for (const w of byContext.get(context)?.result.warnings ?? []) {
          if (!("metric" in w) || w.metric !== read) continue;
          add(saidOf(w, key, read, where));
        }
      }
    }
    for (const b of blends) {
      const providers = blendOverlap(b.definition);
      if (providers.length > 1) add({ code: "attribution_overlap", metric: b.metric, providers });
    }
    return out;
  }

  function lookupsOf() {
    const lookups = mergedLookups(results);
    return lookups.length > 0 ? { lookups } : {};
  }
}

/** A warning about a key a tree read, said of the asked key, a condition named by what it reads. */
function saidOf(
  w: Extract<QueryWarning, { metric: string }>,
  asked: string,
  read: string,
  where: readonly RowCondition[],
): QueryWarning {
  switch (w.code) {
    case "unbound_metric":
    case "not_by_period":
      return { ...w, metric: asked, input: read };
    case "not_by_dimension": {
      const at = w.dimension.startsWith(WHERE_KEY)
        ? Number(w.dimension.slice(WHERE_KEY.length))
        : NaN;
      const condition = Number.isNaN(at) ? undefined : where[at];
      const dimension = condition
        ? (condition.when.flatMap((t) => conditionsOf({ when: [t] }).map((c) => c.field))[0] ??
          w.dimension)
        : w.dimension;
      return { ...w, metric: asked, input: read, dimension };
    }
    default:
      return { ...w, metric: asked };
  }
}

/** One value of the arithmetic, null where it has no data, blocked where it can't be given. */
function calculate(op: Calculation, left: Value, right: Value): Value {
  if (left === BLOCKED || right === BLOCKED) return BLOCKED;
  switch (op) {
    case "add":
      if (left === null) return right;
      if (right === null) return left;
      return left.plus(right);
    case "subtract":
      return left === null || right === null ? null : left.minus(right);
    case "multiply":
      return left === null || right === null ? null : left.times(right);
    case "divide":
      return left === null || right === null || right.isZero() ? null : left.div(right);
  }
}

const rowId = (row: { from: string; to: string; dimensions?: Record<string, string | null> }) =>
  JSON.stringify([row.from, row.to, row.dimensions ?? null]);

/** By group value, "(not set)" last, as the sourced query orders them. */
function byGroup(a: PeriodRow, b: PeriodRow, groupBy: string | undefined): number {
  if (groupBy === undefined) return 0;
  const [x, y] = [a.dimensions?.[groupBy] ?? null, b.dimensions?.[groupBy] ?? null];
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return x.localeCompare(y);
}

/** The groups rows hold, each once. */
function groupsOf(rows: readonly PeriodRow[], key: string): (string | null)[] {
  return [...new Set(rows.map((r) => r.dimensions?.[key] ?? null))].sort((a, b) =>
    a === null || b === null ? (a === b ? 0 : a === null ? 1 : -1) : a.localeCompare(b),
  );
}

/** Every source each read read, once, with every connection any read of it had. */
function mergedSources(results: readonly SourcedResult[]): SourceRead[] {
  const byKey = new Map<string, SourceRead>();
  for (const r of results) {
    for (const s of r.sources) {
      const seen = byKey.get(s.key);
      if (!seen) {
        byKey.set(s.key, { key: s.key, connections: [...s.connections] });
        continue;
      }
      for (const c of s.connections) {
        if (!seen.connections.some((x) => x.id === c.id)) seen.connections.push(c);
      }
    }
  }
  return [...byKey.values()];
}

/**
 * A brand's custom metrics as the catalog lists metrics: each by the key it's asked for, with its
 * label, unit, direction and source, beside the standard ones. Archived ones only with `archived`.
 */
export async function brandCustomMetrics(
  tx: ScopedTx,
  brandId: string,
  opts: { archived?: boolean } = {},
): Promise<
  {
    key: string;
    label: string;
    unit: MetricUnit;
    direction: "up" | "down" | "neutral";
    source: string;
    archived: boolean;
  }[]
> {
  const metrics = await listCustomMetrics(tx, brandId, opts);
  return metrics.map((m) => ({
    key: m.queryKey,
    label: m.label,
    unit: m.unit,
    direction: m.direction,
    source: m.source,
    archived: m.archivedAt !== null,
  }));
}
