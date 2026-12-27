// Reads how each target is doing: its span today, the value so far through the semantic layer, and
// the judgment from @backcast/goals. Runs in the caller's transaction, inside one workspace.
//
// A target reads one source (`spend@meta-ads`, ADR 0042) or a team's custom metric, which may read
// several (`metric.paid_cpo`, ADR 0045). A target still on a bare key that reads more than one
// source for the brand isn't measured: Backcast never adds sources together on its own, so it
// waits for the team to pick one source or a custom metric.
//
// A target on an effort, or on an engagement's efforts, reads only their linked campaigns, sends
// and flows (ADR 0042, items 60 to 64): one source as it is, and a bare key as the efforts' own,
// with each platform's part beside the total.
import {
  isCustomMetricQueryKey,
  PickedMetricKey,
  type MetricNode,
  type QueryWarning as WireWarning,
} from "@backcast/core";
import { listCustomMetrics, type CustomMetricRecord, type ScopedTx } from "@backcast/db";
import {
  addDays,
  assessTarget,
  listEfforts,
  listEngagements,
  listTargets,
  listTargetVersions,
  measuredSpan,
  targetSpan,
  valueForSpan,
  type EngagementSummary,
  type Span,
  type TargetProgress,
  type TargetSummary,
  type TargetVersion,
} from "@backcast/goals";
import { runQuery } from "./api.ts";
import { baseInput, getMetric, inputsOf, isCustomMetricKey, isRate } from "./catalog.ts";
import { customMetricSources } from "./custom.ts";
import { EFFORT_DIMENSION } from "./effort-scope.ts";
import { queryEffortMetrics } from "./efforts.ts";
import { metricInfo, type MetricInfo, type MetricNames } from "./metric-info.ts";
import { brandPickedMetrics, type BrandPickedMetric } from "./picked.ts";
import { providerName } from "./provider-names.ts";
import { QueryError, retentionWarning, type QueryWarning } from "./query.ts";
import { brandBareKeyReads, parseSourcedKey } from "./sources.ts";

/** An amount in `currency` that had no FX rate, on the first such day. */
export interface MissingRate {
  currency: string;
  date: string;
}

export type ProgressView =
  | {
      kind: "measured";
      span: Span;
      measured: Span | null;
      actual: string | null;
      /** The target value it's judged on: the one in force on the span's last day. */
      value: string;
      cumulative: boolean;
      progress: TargetProgress;
      /** On efforts across platforms (ADR 0042): each platform's value over the same days. */
      parts?: { key: string; value: string | null }[];
      /** Why `actual` is null, when it's for want of these FX rates and not of data (ADR 0062). */
      missingRates?: MissingRate[];
    }
  /**
   * Not judged: no value in force, no span today, a metric with no source, or a query the semantic
   * layer refuses (a metric gone from the catalog, a custom metric gone, a run longer than a query may
   * cover). On efforts: a metric no campaign, send or flow owns, so they can't be measured on it
   * (`not_by_effort`), or none of their links on a source of it (`no_links`). `efforts` is no
   * longer given: efforts are measured (ADR 0042, item 64).
   */
  | {
      kind: "unmeasured";
      reason:
        | "efforts"
        | "no_value"
        | "no_span"
        | "no_source"
        | "unanswerable"
        | "not_by_effort"
        | "no_links";
    }
  /**
   * A bare key that reads more than one source for the brand (ADR 0042): `sources` are the
   * providers, or the sheets' and files' connection ids, it would add together. A team's custom
   * metric, or one source, measures it.
   */
  | { kind: "unmeasured"; reason: "source_required"; sources: string[] }
  /**
   * Its span starts before the first day the data retention setting keeps (ADR 0025): all of it
   * was removed, or the part before `removedBefore` was, so it can't be judged.
   */
  | {
      kind: "unmeasured";
      reason: "data_retention";
      months: number;
      removedBefore: string;
      whole: boolean;
    };

/** How each picked field a target reads adds up (ADR 0044), by its key. */
export type PickedAggregations = ReadonlyMap<string, "sum" | "distinct">;

/**
 * Whether a metric adds up over days, so its targets are paced: a sourced key as its catalog
 * metric does, a custom metric when its steps do, and a picked field (ADR 0044) when it's a
 * `sum`, never one that counts people per period.
 */
export function isCumulative(
  metricKey: string,
  custom?: ReadonlyMap<string, MetricNode>,
  picked?: PickedAggregations,
): boolean {
  if (isCustomMetricQueryKey(metricKey)) {
    const steps = custom?.get(metricKey);
    return steps !== undefined && stepsCumulative(steps, custom, picked);
  }
  if (PickedMetricKey.safeParse(metricKey).success) return picked?.get(metricKey) === "sum";
  const m = getMetric(parseSourcedKey(metricKey)?.metric ?? metricKey);
  return m !== undefined && !isRate(m) && m.aggregation === "sum" && m.additive;
}

/**
 * Whether a custom metric's steps add up over days (ADR 0044): a filter of a metric that does, a
 * sum or difference of two that do, and one that does times or divided by a number. A product or
 * quotient of two metrics is a rate, never paced. A custom metric it reads counts by its
 * own steps; one it can't see (`custom` without it) isn't paced.
 */
function stepsCumulative(
  node: MetricNode,
  custom: ReadonlyMap<string, MetricNode> | undefined,
  picked: PickedAggregations | undefined,
  seen: ReadonlySet<string> = new Set(),
): boolean {
  const steps = (n: MetricNode) => stepsCumulative(n, custom, picked, seen);
  switch (node.kind) {
    case "number":
      return false;
    case "filtered":
      return steps(node.of);
    case "calculated": {
      const [l, r] = [node.left, node.right];
      if (node.op === "add" || node.op === "subtract") return steps(l) && steps(r);
      if (r.kind === "number") return steps(l);
      if (l.kind === "number" && node.op === "multiply") return steps(r);
      return false;
    }
    case "metric": {
      if (seen.has(node.key)) return false;
      const own = custom?.get(node.key);
      if (own) return stepsCumulative(own, custom, picked, new Set([...seen, node.key]));
      if (isCustomMetricQueryKey(node.key)) return false;
      return isCumulative(node.key, undefined, picked);
    }
  }
}

/**
 * Whether both parts of a ratio add up over days, as `isCumulative` says of each (ADR 0062): a
 * catalog rate's two inputs, or the two sides of a custom metric's last division. False for
 * anything that isn't a ratio.
 */
export function partsCumulative(
  key: string,
  custom?: ReadonlyMap<string, MetricNode>,
  picked?: PickedAggregations,
): boolean {
  const own = custom?.get(key);
  if (own) return stepsPartsCumulative(own, custom, picked, new Set([key]));
  const m = getMetric(parseSourcedKey(key)?.metric ?? key);
  return m !== undefined && isRate(m) && inputsOf(m).every((i) => isCumulative(baseInput(i)));
}

function stepsPartsCumulative(
  node: MetricNode,
  custom: ReadonlyMap<string, MetricNode> | undefined,
  picked: PickedAggregations | undefined,
  seen: ReadonlySet<string>,
): boolean {
  if (node.kind === "filtered") return stepsPartsCumulative(node.of, custom, picked, seen);
  if (node.kind === "metric") {
    const own = seen.has(node.key) ? undefined : custom?.get(node.key);
    return own
      ? stepsPartsCumulative(own, custom, picked, new Set([...seen, node.key]))
      : partsCumulative(node.key);
  }
  return (
    node.kind === "calculated" &&
    node.op === "divide" &&
    stepsCumulative(node.left, custom, picked) &&
    stepsCumulative(node.right, custom, picked)
  );
}

/** What `isCumulative` needs to know of some keys: the brand's custom metrics and picked fields. */
export async function loadAggregations(
  tx: ScopedTx,
  brandId: string,
  keys: readonly string[],
): Promise<{ custom: Map<string, MetricNode>; picked: Map<string, "sum" | "distinct"> }> {
  // The brand's custom metrics' steps (ADR 0044), archived ones too, which still answer.
  const custom = new Map<string, MetricNode>();
  if (keys.some(isCustomMetricQueryKey)) {
    for (const m of await listCustomMetrics(tx, brandId, { archived: true })) {
      custom.set(m.queryKey, m.definition);
    }
  }
  // How each picked field adds up (ADR 0044): a `sum` is paced, people counted per period aren't.
  const picked = new Map<string, "sum" | "distinct">();
  if (keys.some(isPickedMetric) || custom.size > 0) {
    for (const p of await brandPickedMetrics(tx, brandId)) picked.set(p.key, p.aggregation);
  }
  return { custom, picked };
}

/**
 * Names for target keys the catalog can't name on its own (ADR 0042): the brand's custom metrics,
 * archived ones too, by label, picked fields, and each sheet's or file's column by its header and
 * the sheet's name. Sourced catalog keys need none: `metricInfo`
 * names them ("Spend · Meta Ads").
 */
export async function loadTargetNames(
  tx: ScopedTx,
  brandId: string,
  keys: readonly string[],
): Promise<Map<string, MetricInfo>> {
  const out = new Map<string, MetricInfo>();
  const all = new Set(keys);
  // A field a connection picked (ADR 0044): by its platform's label, with its one source.
  if (keys.some(isPickedMetric)) {
    for (const p of await brandPickedMetrics(tx, brandId)) out.set(p.key, pickedMetricInfo(p));
  }
  // A team's custom metrics (ADR 0044), archived ones too: by label, with their one source.
  if (keys.some(isCustomMetricQueryKey)) {
    for (const m of await listCustomMetrics(tx, brandId, { archived: true })) {
      out.set(m.queryKey, customMetricInfo(m));
    }
  }
  const custom = [...all].flatMap((key) => {
    const parsed = parseSourcedKey(key);
    return parsed && isCustomMetricKey(parsed.metric) ? [{ key, ...parsed }] : [];
  });
  if (custom.length === 0) return out;
  const fed = await customMetricSources(tx, brandId, [...new Set(custom.map((c) => c.metric))]);
  for (const c of custom) {
    const one = fed
      .find((f) => f.metric === c.metric)
      ?.connections.find((conn) => conn.id === c.source);
    if (!one) continue;
    out.set(c.key, {
      key: c.key,
      label: `${one.header} · ${one.name}`,
      name: one.header,
      source: one.name,
      unit: "count",
      direction: "neutral",
    });
  }
  return out;
}

const isPickedMetric = (key: string) => PickedMetricKey.safeParse(key).success;

/** A picked field's name and unit, with its source, as reports name it: "Quote value · GA4". */
function pickedMetricInfo(p: BrandPickedMetric): MetricInfo {
  const source = providerName(p.source);
  return {
    key: p.key,
    label: `${p.label} · ${source}`,
    name: p.label,
    source,
    unit: p.unit,
    direction: "neutral",
  };
}

/** A custom metric's name, unit and direction, with its source, as reports name it. */
function customMetricInfo(m: CustomMetricRecord): MetricInfo {
  // One across sources (ADR 0045) is named by its own name alone.
  const source =
    m.source === null ? undefined : (metricInfo(`spend@${m.source}`).source ?? m.source);
  return {
    key: m.queryKey,
    label: source === undefined ? m.label : `${m.label} · ${source}`,
    name: m.label,
    ...(source === undefined ? {} : { source }),
    unit: m.unit,
    direction: m.direction,
  };
}

export interface OwnerDates {
  startsOn: string | null;
  endsOn: string | null;
}

/**
 * How each target is doing. `today` is in the brand's zone; `asOf`, when given, judges each target
 * as of that day instead (a report for a past month), counting no day after it.
 */
export async function loadTargetProgress(
  tx: ScopedTx,
  brandId: string,
  targets: readonly TargetSummary[],
  ownerOf: (t: TargetSummary) => OwnerDates | undefined,
  history: ReadonlyMap<string, readonly TargetVersion[]>,
  opts: {
    today: string;
    now: Date;
    asOf?: string;
  },
): Promise<Map<string, ProgressView>> {
  const { today, now } = opts;
  const asOf = opts.asOf && opts.asOf < today ? opts.asOf : undefined;
  const { custom, picked } = await loadAggregations(
    tx,
    brandId,
    targets.map((t) => t.metricKey),
  );
  const out = new Map<string, ProgressView>();
  // The efforts an engagement reads when it reads only its efforts: its active ones.
  const engagementEfforts = new Map<string, string[]>();
  async function effortsOf(t: TargetSummary): Promise<string[] | null> {
    if (t.effortId !== null) return [t.effortId];
    if (t.reads !== "efforts" || t.engagementId === null) return null;
    let ids = engagementEfforts.get(t.engagementId);
    if (!ids) {
      const listed = await listEfforts(tx, brandId, {
        engagementId: t.engagementId,
        status: "active",
        limit: 2000,
      });
      ids = listed.map((e) => e.id);
      engagementEfforts.set(t.engagementId, ids);
    }
    return ids;
  }
  for (const t of targets) {
    const key = t.metricKey;
    const effortIds = await effortsOf(t);
    // What the query asks for: the target's key, or for a bare key left from before metrics by
    // source, the one source it reads, so its number is the same. A bare key on efforts is their
    // own (one source as it is, several added together), read through the effort scope and
    // never `runQuery`, so it's never refused as `source_required`.
    let asked = key;
    if (effortIds === null && !isCustomMetricQueryKey(key) && !parseSourcedKey(key)) {
      // A bare key adds every source the brand has for it: more than one is a total no one made.
      const sources = await brandBareKeyReads(tx, brandId, key, t.revenueScope ?? undefined);
      if (sources.length > 1) {
        out.set(t.id, { kind: "unmeasured", reason: "source_required", sources });
        continue;
      }
      if (sources.length === 0) {
        out.set(t.id, { kind: "unmeasured", reason: "no_source" });
        continue;
      }
      asked = `${key}@${sources[0]}`;
    }
    const owner = ownerOf(t);
    // As of a past day, a run with no end ran through that day: targetSpan ends it the day before
    // the day it's given, so it's given the day after.
    const ref = asOf ? (t.period === "whole" ? addDays(asOf, 1) : asOf) : today;
    const span = owner ? targetSpan(t.period, ref, owner) : null;
    if (!span) {
      out.set(t.id, { kind: "unmeasured", reason: "no_span" });
      continue;
    }
    // Judged on the value in force at the span's end, which may not be today's; as of a past day,
    // never on a value set after it.
    const valueSpan = asOf && span.to > asOf ? { ...span, to: asOf } : span;
    const value = valueForSpan(history.get(t.id) ?? [], valueSpan, asOf ?? today);
    if (value === null) {
      out.set(t.id, { kind: "unmeasured", reason: "no_value" });
      continue;
    }
    // Days the data retention setting removed are gone, not missing (ADR 0025).
    // A span partly removed isn't judged either: its value so far would count only the days kept,
    // paced against the whole span.
    const cut = retentionWarning(span.from, undefined, now);
    if (cut) {
      out.set(t.id, {
        kind: "unmeasured",
        reason: "data_retention",
        months: cut.months,
        removedBefore: cut.removedBefore,
        whole: span.to < cut.removedBefore,
      });
      continue;
    }
    const known = isCustomMetricQueryKey(key)
      ? custom.has(key)
      : isPickedMetric(key)
        ? picked.has(key)
        : getMetric(parseSourcedKey(key)?.metric ?? key) !== undefined;
    if (!known) {
      out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
      continue;
    }
    const cumulative = isCumulative(key, custom, picked);
    // The last day that may count: yesterday, or the day asked about if that's earlier.
    const yesterday = asOf ?? addDays(today, -1);
    let actual: string | null = null;
    let measured: Span | null = null;
    let parts: { key: string; value: string | null }[] | undefined;
    let missingRates: MissingRate[] = [];
    if (yesterday >= span.from) {
      if (effortIds !== null) {
        const read = await measureEfforts(
          key,
          effortIds,
          span.from,
          yesterday < span.to ? yesterday : span.to,
        );
        if ("reason" in read) {
          out.set(t.id, { kind: "unmeasured", reason: read.reason });
          continue;
        }
        measured = measuredSpan(span, read.completeThrough);
        actual = measured ? read.actual : null;
        if (read.parts) {
          parts = read.parts.map((p) => ({ ...p, value: measured ? p.value : null }));
        }
        missingRates = ratesMissing(read.warnings);
        out.set(
          t.id,
          measuredView(t, span, measured, actual, value, cumulative, parts, missingRates),
        );
        continue;
      }
      let res;
      try {
        res = await runQuery(
          tx,
          {
            brand_id: brandId,
            metrics: [asked],
            from: span.from,
            to: yesterday < span.to ? yesterday : span.to,
            granularity: "total",
            ...(t.revenueScope ? { revenue_scope: t.revenueScope } : {}),
            ...(t.revenueBasis ? { revenue_basis: t.revenueBasis } : {}),
          },
          { now, reader: "internal" },
        );
      } catch (error) {
        // One target the query can't answer mustn't take the page down with it.
        if (!(error instanceof QueryError)) throw error;
        out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
        continue;
      }
      if (res.meta.warnings.some((w) => w.code === "unbound_metric" && w.metric === asked)) {
        out.set(t.id, { kind: "unmeasured", reason: "no_source" });
        continue;
      }
      measured = measuredSpan(span, res.meta.complete_through);
      const row = res.rows[0];
      actual = measured ? (row?.values[asked] ?? null) : null;
      missingRates = ratesMissing(res.meta.warnings);
    }
    out.set(t.id, measuredView(t, span, measured, actual, value, cumulative, parts, missingRates));
  }
  return out;

  /**
   * A target on efforts, read through the semantic layer's effort scope: the value, and for a
   * bare key, each platform's part in order.
   */
  async function measureEfforts(
    key: string,
    effortIds: readonly string[],
    from: string,
    to: string,
  ): Promise<
    | {
        completeThrough: string;
        warnings: readonly QueryWarning[];
        actual: string | null;
        parts?: { key: string; value: string | null }[];
      }
    | { reason: "not_by_effort" | "no_links" | "unanswerable" }
  > {
    let res;
    try {
      res = await queryEffortMetrics(tx, {
        brandId,
        metrics: [key],
        from,
        to,
        granularity: "total",
        now,
        effortIds,
      });
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
      return { reason: "unanswerable" };
    }
    const own = res.warnings.filter((w) => "metric" in w && w.metric === key);
    if (own.some((w) => w.code === "not_by_dimension" && w.dimension === EFFORT_DIMENSION)) {
      return { reason: "not_by_effort" };
    }
    if (own.some((w) => w.code === "unbound_metric")) return { reason: "no_links" };
    const row = res.rows[0];
    const order = res.effortTotals.find((b) => b.metric === key)?.parts;
    return {
      completeThrough: res.completeThrough,
      warnings: res.warnings,
      actual: row?.values[key] ?? null,
      ...(order
        ? { parts: order.map((p) => ({ key: p, value: row?.parts?.[key]?.[p] ?? null })) }
        : {}),
    };
  }
}

/** A measured target's view, judged by @backcast/goals. */
function measuredView(
  t: TargetSummary,
  span: Span,
  measured: Span | null,
  actual: string | null,
  value: string,
  cumulative: boolean,
  parts: { key: string; value: string | null }[] | undefined,
  missingRates: MissingRate[],
): ProgressView {
  const progress = assessTarget({
    rule: t.rule,
    target: Number(value),
    actual: actual === null ? null : Number(actual),
    cumulative,
    span,
    measured,
  });
  return {
    kind: "measured",
    span,
    measured,
    actual,
    value,
    cumulative,
    progress,
    ...(parts ? { parts } : {}),
    ...(measured && actual === null && missingRates.length > 0 ? { missingRates } : {}),
  };
}

/** The rates a query's warnings say were missing: the semantic layer's or the wire's. */
const ratesMissing = (warnings: readonly (QueryWarning | WireWarning)[]): MissingRate[] =>
  warnings.flatMap((w) =>
    w.code === "missing_fx_rate" ? [{ currency: w.currency, date: w.date }] : [],
  );

export interface RunningTargets {
  /** The engagements that ran during the days, each with its targets, in the engagements' order. */
  engagements: { engagement: EngagementSummary; targets: TargetSummary[] }[];
  progress: Map<string, ProgressView>;
  /** Names of the custom metrics and sheets' columns the targets read (ADR 0042). */
  names: MetricNames;
}

const overlaps = (e: EngagementSummary, span: { from: string; to: string }) =>
  (e.startsOn === null || e.startsOn <= span.to) && (e.endsOn === null || e.endsOn >= span.from);

/**
 * The targets of the engagements that ran during some days, as the reader may see them, with their
 * progress as of the last day: the monthly report's Targets card and a report's targets module.
 * Engagements archived since still count: a past period doesn't change.
 */
export async function loadRunningTargets(
  tx: ScopedTx,
  brandId: string,
  span: { from: string; to: string },
  opts: { reader: "internal" | "shared"; today: string; now: Date; engagementId?: string },
): Promise<RunningTargets> {
  const { reader, today, now } = opts;
  const running = (await listEngagements(tx, brandId)).filter(
    (e) => overlaps(e, span) && (opts.engagementId === undefined || e.id === opts.engagementId),
  );
  const byId = new Map(running.map((e) => [e.id, e]));
  // Only targets that had a value by the last day: one set later never applied to it.
  const targets = (await listTargets(tx, brandId, { reader, day: span.to })).filter(
    (t) => t.engagementId !== null && byId.has(t.engagementId) && t.value !== null,
  );
  const history = new Map<string, TargetVersion[]>();
  for (const t of targets)
    history.set(t.id, await listTargetVersions(tx, brandId, t.id, { reader }));
  const progress = await loadTargetProgress(
    tx,
    brandId,
    targets,
    (t) => (t.engagementId ? byId.get(t.engagementId) : undefined),
    history,
    { today, now, asOf: span.to },
  );
  const engagements = running
    .map((engagement) => ({
      engagement,
      targets: targets.filter((t) => t.engagementId === engagement.id),
    }))
    .filter((e) => e.targets.length > 0);
  const names = await loadTargetNames(
    tx,
    brandId,
    targets.map((t) => t.metricKey),
  );
  return { engagements, progress, names };
}
