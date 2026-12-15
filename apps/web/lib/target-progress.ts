// Reads how each target is doing: its span today, the value so far through the semantic layer, and
// the judgment from @backcast/goals. Runs in the caller's transaction, inside one workspace.
//
// With sourced metrics on (ADR 0042), a target reads one source (`spend@meta-ads`) or a team's
// blend (`blend.total_ad_spend`), and a blend's value comes with each part's. A target still on a
// bare key that reads more than one source for the brand isn't measured: Backcast never adds
// sources together on its own, so it waits for the team to accept a blend or pick one source.
import { BLEND_KEY_PREFIX, isBlendKey, sourcedMetricsEnabled } from "@backcast/core";
import { blendParts } from "@backcast/core/blends";
import type { BlendDefinition } from "@backcast/core";
import { listBlends, type ScopedTx } from "@backcast/db";
import {
  addDays,
  assessTarget,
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
  customMetricSources,
  getMetric,
  isCustomMetricKey,
  isRate,
  parseSourcedKey,
  QueryError,
  retentionWarning,
  runQuery,
} from "@backcast/semantic";
import { blendUnit } from "./blends.ts";
import { BARE_GROUP, reportMetricOptions } from "./report-metrics.ts";
import { metricInfo, type MetricInfo, type MetricNames } from "./report-view.ts";
import { TARGET_CHOICES } from "./targets.ts";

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
   * Not judged: an effort's target or one reading only its efforts (campaign-level data isn't
   * queryable yet), no value in force, no span today, a metric with no source, or a query the
   * semantic layer refuses (a metric gone from the catalog, a blend gone, a run longer than a
   * query may cover).
   */
  | {
      kind: "unmeasured";
      reason: "efforts" | "no_value" | "no_span" | "no_source" | "unanswerable";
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

/**
 * Whether a metric adds up over days, so its targets are paced: a sourced key as its catalog
 * metric does, and a blend when it's a sum of parts that each do (a ratio never does).
 */
export function isCumulative(metricKey: string, blend?: BlendDefinition): boolean {
  if (blend) return blend.kind === "sum" && blend.parts.every((p) => isCumulative(p));
  const m = getMetric(parseSourcedKey(metricKey)?.metric ?? metricKey);
  return m !== undefined && !isRate(m) && m.aggregation === "sum" && m.additive;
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
  if (keys.some(isBlendKey)) {
    for (const b of await listBlends(tx, brandId, { archived: true })) {
      const key = `${BLEND_KEY_PREFIX}${b.key}`;
      out.set(key, {
        key,
        label: b.label,
        name: b.label,
        unit: blendUnit(b.definition, (k) => metricInfo(k).unit),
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
  const out = new Map<string, ProgressView>();
  for (const t of targets) {
    if (t.effortId !== null || t.reads === "efforts") {
      out.set(t.id, { kind: "unmeasured", reason: "efforts" });
      continue;
    }
    const key = t.metricKey;
    const blend = blends.get(key);
    if (sourced && !isBlendKey(key) && !parseSourcedKey(key)) {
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
      : getMetric(parseSourcedKey(key)?.metric ?? key) !== undefined;
    if (!known) {
      out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
      continue;
    }
    const cumulative = isCumulative(key, blend);
    const target = Number(value);
    // The last day that may count: yesterday, or the day asked about if that's earlier.
    const yesterday = asOf ?? addDays(today, -1);
    let actual: string | null = null;
    let measured: Span | null = null;
    let parts: { key: string; value: string | null }[] | undefined;
    if (yesterday >= span.from) {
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
    const progress = assessTarget({
      rule: t.rule,
      target,
      actual: actual === null ? null : Number(actual),
      cumulative,
      span,
      measured,
    });
    out.set(t.id, {
      kind: "measured",
      span,
      measured,
      actual,
      value,
      cumulative,
      progress,
      ...(parts ? { parts } : {}),
    });
  }
  return out;
}
