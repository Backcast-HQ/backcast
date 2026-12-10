// Reads how each target is doing: its span today, the value so far through the semantic layer, and
// the judgement from @backcast/goals. Runs in the caller's transaction, inside one workspace.
import type { ScopedTx } from "@backcast/db";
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
import { getMetric, isRate, QueryError, retentionWarning, runQuery } from "@backcast/semantic";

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
    }
  /**
   * Not judged: an effort's target or one reading only its efforts (campaign-level data isn't
   * queryable yet), no value in force, no span today, a metric with no source, or a query the
   * semantic layer refuses (a metric gone from the catalog, a run longer than a query may cover).
   */
  | {
      kind: "unmeasured";
      reason: "efforts" | "no_value" | "no_span" | "no_source" | "unanswerable";
    }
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

/** Whether a metric adds up over days, so its targets are paced. */
export function isCumulative(metricKey: string): boolean {
  const m = getMetric(metricKey);
  return m !== undefined && !isRate(m) && m.aggregation === "sum" && m.additive;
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
  const out = new Map<string, ProgressView>();
  for (const t of targets) {
    if (t.effortId !== null || t.reads === "efforts") {
      out.set(t.id, { kind: "unmeasured", reason: "efforts" });
      continue;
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
    const cumulative = isCumulative(t.metricKey);
    const target = Number(value);
    // The last day that may count: yesterday, or the day asked about if that's earlier.
    const yesterday = asOf ?? addDays(today, -1);
    let actual: string | null = null;
    let measured: Span | null = null;
    if (!getMetric(t.metricKey)) {
      out.set(t.id, { kind: "unmeasured", reason: "unanswerable" });
      continue;
    }
    if (yesterday >= span.from) {
      let res;
      try {
        res = await runQuery(
          tx,
          {
            brand_id: brandId,
            metrics: [t.metricKey],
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
      if (res.meta.warnings.some((w) => w.code === "unbound_metric")) {
        out.set(t.id, { kind: "unmeasured", reason: "no_source" });
        continue;
      }
      measured = measuredSpan(span, res.meta.complete_through);
      actual = measured ? (res.rows[0]?.values[t.metricKey] ?? null) : null;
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
    });
  }
  return out;
}
