// Reads how each target is doing: its span today, the value so far through the semantic layer, and
// the judgment from @backcast/goals. Runs in the caller's transaction, inside one workspace.
//
// With sourced metrics on (ADR 0042), a target reads one source (`spend@meta-ads`) or a team's
// blend (`blend.total_ad_spend`), and a blend's value comes with each part's. A target still on a
// bare key that reads more than one source for the brand isn't measured: Backcast never adds
// sources together on its own, so it waits for the team to accept a blend or pick one source.
//
// A target on an effort, or on an engagement's efforts, reads only their linked campaigns, sends
// and flows (ADR 0042, items 60 to 64): one source as it is, and a bare key as the efforts' own,
// with each platform's part beside the total.
import {
  BLEND_KEY_PREFIX,
  isBlendKey,
  isCustomMetricQueryKey,
  PickedMetricKey,
  sourcedMetricsEnabled,
  type MetricNode,
} from "@backcast/core";
import { blendParts } from "@backcast/core/blends";
import type { BlendDefinition } from "@backcast/core";
import {
  listBlends,
  listCustomMetrics,
  type CustomMetricRecord,
  type ScopedTx,
} from "@backcast/db";
import {
  addDays,
  assessTarget,
  listEfforts,
  measuredSpan,
  targetSpan,
  valueForSpan,
  type Span,
  type TargetProgress,
  type TargetSummary,
  type TargetVersion,
} from "@backcast/goals";
import {
  brandBareKeyReads,
  brandPickedMetrics,
  customMetricSources,
  getMetric,
  isCustomMetricKey,
  isRate,
  EFFORT_DIMENSION,
  effortSources,
  parseSourcedKey,
  queryEffortMetrics,
  QueryError,
  retentionWarning,
  runQuery,
  type BrandPickedMetric,
} from "@backcast/semantic";
import { blendUnit } from "./blends.ts";
import { providerName } from "./connections.ts";
import { EFFORTS_GROUP } from "./effort-note.ts";
import { BARE_GROUP, reportMetricOptions } from "./report-metrics.ts";
import { metricInfo, type MetricInfo, type MetricNames } from "./report-view.ts";
import { effortKeyAllowed, TARGET_CHOICES } from "./targets.ts";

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
      /** A blend's parts (ADR 0042): each part's value over the same days, in its order. */
      parts?: { key: string; value: string | null }[];
    }
  /**
   * Not judged: no value in force, no span today, a metric with no source, or a query the semantic
   * layer refuses (a metric gone from the catalog, a blend gone, a run longer than a query may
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
   * providers, or the sheets' and files' connection ids, it would add together. A team's blend,
   * or one source, measures it.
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
 * metric does, a blend when it's a sum of parts that each do (a ratio never does), and a picked
 * field (ADR 0044) when it's a `sum`, never one that counts people per period.
 */
export function isCumulative(
  metricKey: string,
  blend?: BlendDefinition,
  custom?: ReadonlyMap<string, MetricNode>,
  picked?: PickedAggregations,
): boolean {
  if (blend) {
    if (blend.kind === "calculated") return stepsCumulative(blend.definition, custom, picked);
    return (
      blend.kind === "sum" && blend.parts.every((p) => isCumulative(p, undefined, custom, picked))
    );
  }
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
 * quotient of two metrics is a rate, never paced. A blend or custom metric it reads counts by its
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
      if (isBlendKey(node.key) || isCustomMetricQueryKey(node.key)) return false;
      return isCumulative(node.key, undefined, undefined, picked);
    }
  }
}

/**
 * Names for target keys the catalog can't name on its own (ADR 0042): the brand's blends, archived
 * ones too, by label with the blend mark, and each sheet's or file's column, a target's or a
 * blend's part, by its header and the sheet's name. Sourced catalog keys need none: `metricInfo`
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
  if (keys.some(isBlendKey)) {
    for (const b of await listBlends(tx, brandId, { archived: true })) {
      const key = `${BLEND_KEY_PREFIX}${b.key}`;
      out.set(key, {
        key,
        label: b.label,
        name: b.label,
        unit: blendUnit(b.definition, (k) => metricInfo(k).unit, b.unit),
        direction: b.direction,
        blend: true,
      });
      for (const p of blendParts(b.definition)) all.add(p.key);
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
  const source = metricInfo(`spend@${m.source}`).source ?? m.source;
  return {
    key: m.queryKey,
    label: `${m.label} · ${source}`,
    name: m.label,
    source,
    unit: m.unit,
    direction: m.direction,
  };
}

/** A target key's name, unit and blend mark, from `names` where the catalog can't say. */
export const targetMetric = (key: string, names?: MetricNames): MetricInfo =>
  metricInfo(key, undefined, names);

/**
 * The metrics a new target can pick for a brand. With sourced metrics off, the catalog's. With them
 * on (ADR 0042), what the report builder offers, each metric on each source the brand has, then
 * its blends, but never a bare key: a new target names its source or a blend.
 */
export async function targetMetricChoices(
  tx: ScopedTx,
  brandId: string,
  opts: { sourced?: boolean } = {},
): Promise<{ value: string; label: string; group?: string }[]> {
  const sourced = opts.sourced ?? sourcedMetricsEnabled();
  if (!sourced) return TARGET_CHOICES.metrics;
  return (await reportMetricOptions(tx, brandId, { sourced }))
    .filter((o) => o.group !== BARE_GROUP)
    .map((o) => ({ value: o.key, label: o.label, ...(o.group ? { group: o.group } : {}) }));
}

/**
 * The metrics a new target on efforts can pick (ADR 0042, item 64): only what their campaigns,
 * sends and flows report. With sourced metrics off, those catalog metrics, each the efforts' own
 * across their platforms. With them on, each on each of the brand's sources it's read from for an
 * effort, then, where the brand has more than one of those, the metric across the efforts'
 * platforms (`EFFORTS_GROUP`), shown with each platform's part. No team blends: a blend is the
 * brand's.
 */
export async function effortMetricChoices(
  tx: ScopedTx,
  brandId: string,
  opts: { sourced?: boolean } = {},
): Promise<{ value: string; label: string; group?: string }[]> {
  const sourced = opts.sourced ?? sourcedMetricsEnabled();
  if (!sourced) return TARGET_CHOICES.metrics.filter((m) => effortKeyAllowed(m.value, false));
  const own = (await reportMetricOptions(tx, brandId, { sourced }))
    .filter((o) => o.group !== BARE_GROUP && effortKeyAllowed(o.key, true))
    .map((o) => ({ value: o.key, label: o.label, ...(o.group ? { group: o.group } : {}) }));
  const providers = new Set(own.map((o) => parseSourcedKey(o.value)?.source ?? ""));
  const across = TARGET_CHOICES.metrics
    .filter(
      (m) =>
        effortKeyAllowed(m.value, true) &&
        effortSources(m.value).filter((p) => providers.has(p)).length > 1,
    )
    .map((m) => ({ ...m, group: EFFORTS_GROUP }));
  return [...own, ...across];
}

export interface OwnerDates {
  startsOn: string | null;
  endsOn: string | null;
}

/**
 * How each target is doing. `today` is in the brand's zone; `asOf`, when given, judges each target
 * as of that day instead (a report for a past month), counting no day after it. `sourced` says
 * whether sourced metrics are on (ADR 0042); by default, BACKCAST_SOURCED_METRICS.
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
    sourced?: boolean;
  },
): Promise<Map<string, ProgressView>> {
  const { today, now } = opts;
  const sourced = opts.sourced ?? sourcedMetricsEnabled();
  const asOf = opts.asOf && opts.asOf < today ? opts.asOf : undefined;
  const blends = new Map<string, BlendDefinition>();
  if (targets.some((t) => isBlendKey(t.metricKey))) {
    for (const b of await listBlends(tx, brandId, { archived: true })) {
      blends.set(`${BLEND_KEY_PREFIX}${b.key}`, b.definition);
    }
  }
  // The brand's custom metrics' steps (ADR 0044), archived ones too, which still answer: what
  // decides whether a target on one, or a blend that reads one, is paced.
  const custom = new Map<string, MetricNode>();
  if (targets.some((t) => isCustomMetricQueryKey(t.metricKey) || blends.size > 0)) {
    for (const m of await listCustomMetrics(tx, brandId, { archived: true })) {
      custom.set(m.queryKey, m.definition);
    }
    for (const [key, def] of blends) {
      if (def.kind === "calculated") custom.set(key, def.definition);
    }
  }
  // How each picked field adds up (ADR 0044): a `sum` is paced, people counted per period aren't.
  const picked = new Map<string, "sum" | "distinct">();
  if (targets.some((t) => isPickedMetric(t.metricKey)) || custom.size > 0) {
    for (const p of await brandPickedMetrics(tx, brandId)) picked.set(p.key, p.aggregation);
  }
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
    const blend = blends.get(key);
    const effortIds = await effortsOf(t);
    // A bare key on efforts is their own: one source as it is, several as the efforts' blend.
    if (sourced && effortIds === null && !isBlendKey(key) && !parseSourcedKey(key)) {
      // A bare key adds every source the brand has for it: more than one is a blend no one made.
      const sources = await brandBareKeyReads(tx, brandId, key, t.revenueScope ?? undefined);
      if (sources.length > 1) {
        out.set(t.id, { kind: "unmeasured", reason: "source_required", sources });
        continue;
      }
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
    const known = isBlendKey(key)
      ? blend !== undefined
      : isCustomMetricQueryKey(key)
        ? custom.has(key)
        : isPickedMetric(key)
          ? picked.has(key)
          : getMetric(parseSourcedKey(key)?.metric ?? key) !== undefined;
    if (!known) {
      out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
      continue;
    }
    const cumulative = isCumulative(key, blend, custom, picked);
    // The last day that may count: yesterday, or the day asked about if that's earlier.
    const yesterday = asOf ?? addDays(today, -1);
    let actual: string | null = null;
    let measured: Span | null = null;
    let parts: { key: string; value: string | null }[] | undefined;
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
        out.set(t.id, measuredView(t, span, measured, actual, value, cumulative, parts));
        continue;
      }
      let res;
      try {
        res = await runQuery(
          tx,
          {
            brand_id: brandId,
            metrics: [key],
            from: span.from,
            to: yesterday < span.to ? yesterday : span.to,
            granularity: "total",
            ...(t.revenueScope ? { revenue_scope: t.revenueScope } : {}),
            ...(t.revenueBasis ? { revenue_basis: t.revenueBasis } : {}),
          },
          { now, reader: "internal", sourcedMetrics: sourced },
        );
      } catch (error) {
        // One target the query can't answer mustn't take the page down with it.
        if (!(error instanceof QueryError)) throw error;
        out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
        continue;
      }
      // A blend's part with no source is only an empty part: the blend adds the rest.
      if (res.meta.warnings.some((w) => w.code === "unbound_metric" && w.metric === key)) {
        out.set(t.id, { kind: "unmeasured", reason: "no_source" });
        continue;
      }
      measured = measuredSpan(span, res.meta.complete_through);
      const row = res.rows[0];
      actual = measured ? (row?.values[key] ?? null) : null;
      if (blend) {
        const own = measured ? row?.parts?.[key] : undefined;
        parts = [...new Set(blendParts(blend).map((p) => p.key))].map((part) => ({
          key: part,
          value: own?.[part] ?? null,
        }));
      }
    }
    out.set(t.id, measuredView(t, span, measured, actual, value, cumulative, parts));
  }
  return out;

  /**
   * A target on efforts, read through the semantic layer's effort scope: the value, and for a
   * bare key (each platform's part) or a blend, its parts in order.
   */
  async function measureEfforts(
    key: string,
    effortIds: readonly string[],
    from: string,
    to: string,
  ): Promise<
    | {
        completeThrough: string;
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
    const blend = blends.get(key);
    const order = blend
      ? [...new Set(blendParts(blend).map((p) => p.key))]
      : res.effortBlends.find((b) => b.metric === key)?.parts;
    return {
      completeThrough: res.completeThrough,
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
  };
}
