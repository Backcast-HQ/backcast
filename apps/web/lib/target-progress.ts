// What the target forms offer, and how a target's metric is named. How a target is doing is the
// semantic layer's (packages/semantic/src/target-progress.ts), so every reader gets one answer.
import type { ScopedTx } from "@backcast/db";
import {
  effortSources,
  metricInfo,
  parseSourcedKey,
  type MetricInfo,
  type MetricNames,
} from "@backcast/semantic";
import { EFFORTS_GROUP } from "./effort-note.ts";
import { reportMetricOptions } from "./report-metrics.ts";
import { effortKeyAllowed, TARGET_CHOICES } from "./targets.ts";

export {
  isCumulative,
  loadTargetNames,
  loadTargetProgress,
  type OwnerDates,
  type PickedAggregations,
  type ProgressView,
} from "@backcast/semantic";

/** A target key's name and unit, from `names` where the catalog can't say. */
export const targetMetric = (key: string, names?: MetricNames): MetricInfo =>
  metricInfo(key, undefined, names);

/**
 * The metrics a new target can pick for a brand (ADR 0042): what the report builder offers, each
 * metric on each source the brand has, then its custom metrics. A new target names its source or
 * is a custom metric.
 */
export async function targetMetricChoices(
  tx: ScopedTx,
  brandId: string,
): Promise<{ value: string; label: string; group?: string }[]> {
  return (await reportMetricOptions(tx, brandId)).map((o) => ({
    value: o.key,
    label: o.label,
    ...(o.group ? { group: o.group } : {}),
  }));
}

/**
 * The metrics a new target on efforts can pick (ADR 0042, item 64): only what their campaigns,
 * sends and flows report: each on each of the brand's sources it's read from for an effort, then,
 * where the brand has more than one of those, the metric across the efforts' platforms
 * (`EFFORTS_GROUP`), shown with each platform's part.
 */
export async function effortMetricChoices(
  tx: ScopedTx,
  brandId: string,
): Promise<{ value: string; label: string; group?: string }[]> {
  const own = (await reportMetricOptions(tx, brandId))
    .filter((o) => effortKeyAllowed(o.key))
    .map((o) => ({ value: o.key, label: o.label, ...(o.group ? { group: o.group } : {}) }));
  const providers = new Set(own.map((o) => parseSourcedKey(o.value)?.source ?? ""));
  const across = TARGET_CHOICES.metrics
    .filter(
      (m) =>
        effortKeyAllowed(m.value) &&
        effortSources(m.value).filter((p) => providers.has(p)).length > 1,
    )
    .map((m) => ({ ...m, group: EFFORTS_GROUP }));
  return [...own, ...across];
}
