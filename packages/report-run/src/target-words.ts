// How targets read (ADR 0011): the rule, the period, the value and the progress in words. Pure, so
// it's tested without a database. By source (ADR 0042), a target names its one source ("spend from
// Meta Ads") or a team's custom metric, by the names the caller loads for it.
import { isCustomMetricQueryKey, type TargetChangeDetail } from "@backcast/core";
import { formatValue, type ValueUnit } from "@backcast/core/format";
import type { TargetPeriod, TargetRule } from "@backcast/db";
import type { TargetStatus } from "@backcast/goals";
import { getMetric, metricInfo, parseSourcedKey, type MetricNames } from "@backcast/semantic";
import { providerName } from "@backcast/semantic/provider-names";
import { EFFORT_METRICS_NOTE } from "./effort-note.ts";
import { inSentence } from "./labels.ts";
import { dayText, removedLabel } from "./retention.ts";

export const RULE_LABELS: Record<TargetRule, string> = {
  reach: "Reach",
  stay_above: "Stay above",
  stay_below: "Stay below",
};

export const PERIOD_LABELS: Record<TargetPeriod, string> = {
  month: "each month",
  quarter: "each quarter",
  whole: "over its whole run",
};

/**
 * A metric's name, or its key if the catalog has dropped it. A sourced key says its source
 * ("Spend · Meta Ads"), and a custom metric or a sheet's column is named from `names` (ADR 0042).
 */
export function metricLabel(key: string, names?: MetricNames): string {
  if (!isCustomMetricQueryKey(key) && !parseSourcedKey(key)) {
    return getMetric(key)?.label ?? key;
  }
  return metricInfo(key, undefined, names).label;
}

/** The unit a target's metric is in: a sourced key's catalog metric's, a custom metric's own. */
const unitOf = (key: string, names?: MetricNames): ValueUnit =>
  isCustomMetricQueryKey(key) || parseSourcedKey(key)
    ? metricInfo(key, undefined, names).unit
    : (getMetric(key)?.unit ?? "count");

/** A target's metric inside a sentence: "revenue", "spend from Meta Ads", or a custom metric's. */
function metricInSentence(key: string, names?: MetricNames): string {
  if (!isCustomMetricQueryKey(key) && !parseSourcedKey(key)) {
    return metricLabel(key).toLowerCase();
  }
  const m = metricInfo(key, undefined, names);
  return m.source ? `${inSentence(m.name)} from ${m.source}` : m.label;
}

/** A target's value as the metric shows it: "$25,000", "2.50%", "4.00×", "1,200". */
export function targetValue(
  metricKey: string,
  value: string,
  currency: string,
  locale?: string,
  names?: MetricNames,
) {
  const unit = unitOf(metricKey, names);
  const n = Number(value);
  // A target shows the value that was set, not a tile's rounding: $1,234.40 stays $1,234.40, and a
  // count can be set in fractions.
  if (unit === "currency") {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 6,
    }).format(n);
  }
  if (unit === "count") {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(n);
  }
  return formatValue(value, { unit, currency, locale }) ?? value;
}

/** "Reach $25,000 revenue each month". */
export function describeTarget(
  t: { metricKey: string; rule: TargetRule; period: TargetPeriod; value: string | null },
  currency: string,
  locale?: string,
  names?: MetricNames,
): string {
  const metric = metricInSentence(t.metricKey, names);
  // A target whose first value starts later has no value today.
  if (t.value === null)
    return `${RULE_LABELS[t.rule]} a ${metric} target ${PERIOD_LABELS[t.period]}, from a later day`;
  const value = targetValue(t.metricKey, t.value, currency, locale, names);
  return `${RULE_LABELS[t.rule]} ${value} ${metric} ${PERIOD_LABELS[t.period]}`;
}

const UNMEASURED: Record<
  "efforts" | "no_value" | "no_span" | "no_source" | "unanswerable" | "not_by_effort" | "no_links",
  string
> = {
  efforts: "Progress on efforts isn't measured yet.",
  not_by_effort: `${EFFORT_METRICS_NOTE} Set this target on the whole brand, or on a metric of the campaigns.`,
  no_links: "None of the efforts' campaigns, sends or flows is on a source of this metric yet.",
  no_value: "No value in force for this period.",
  no_span: "Not running today.",
  no_source: "This metric has no source yet.",
  unanswerable: "Backcast can't measure this target, for its metric or its dates.",
};

/** A source a bare key read, by name: a platform's, or for a sheet's or file's id, "a sheet". */
const sourceWords = (source: string) =>
  /^[0-9a-f-]{36}$/.test(source) ? "a sheet or file" : providerName(source);

/** "A, B and C". */
function listWords(items: readonly string[], locale?: string): string {
  return new Intl.ListFormat(locale ?? "en-US", { type: "conjunction" }).format(items);
}

/**
 * One entry of a target's change log in words (ADR 0042): who changed what it reads, Backcast
 * itself when the move to sources did (ADR 0042, gone in ADR 0045), or a member when they accepted
 * a blend before blends became custom metrics.
 */
export function targetChangeText(
  change: {
    detail: TargetChangeDetail;
    byBackcast: boolean;
    changedBy: string | null;
  },
  locale?: string,
  names?: MetricNames,
): string {
  const who = change.byBackcast ? "Backcast" : (change.changedBy ?? "A removed member");
  const label = (key: string) => metricInfo(key, undefined, names).label;
  const { detail } = change;
  switch (detail.action) {
    case "source":
      return `${who} set it on the one source it read: ${label(detail.to)}.`;
    case "blend":
      // A blend is a custom metric of the same key now (ADR 0045): named as that.
      return `${who} pointed it at the blend ${label(detail.to.replace(/^blend\./, "metric."))}.`;
    case "waiting":
      return `${who} found it added ${listWords([...new Set(detail.sources.map(sourceWords))], locale)} together, so it waits for your team to set it on one source or a custom metric.`;
    case "effort":
      return `${who} found its effort's campaigns on ${listWords(detail.sources.map(sourceWords), locale)}: the effort adds them together, as your team linked them.`;
  }
}

/**
 * Why a target on a bare key isn't measured (ADR 0042): it read several
 * sources added together, which only a team's custom metric may do.
 */
export function sourceRequiredText(sources: readonly string[], locale?: string): string {
  const names = [...new Set(sources.map(sourceWords))];
  return `This read ${listWords(names, locale)} added together. Backcast doesn't add sources on its own: set this target on one source, or on a custom metric your team builds on the Fields page.`;
}

/**
 * A target on efforts across platforms, its parts in words, each with its value over the same
 * days: "Spend · Google Ads $1,200, Spend · Meta Ads no data". Null for any other target.
 */
export function partsText(
  view: { kind: string; parts?: readonly { key: string; value: string | null }[] },
  currency: string,
  locale?: string,
  names?: MetricNames,
): string | null {
  if (view.kind !== "measured" || !view.parts) return null;
  return view.parts
    .map((p) => {
      const m = metricInfo(p.key, undefined, names);
      const value =
        p.value === null ? "no data" : formatValue(p.value, { unit: m.unit, currency, locale });
      return `${m.label} ${value ?? p.value}`;
    })
    .join(", ");
}

const spanText = (from: string, to: string, locale?: string) =>
  new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short", day: "numeric" }).formatRange(
    new Date(`${from}T00:00:00Z`),
    new Date(`${to}T00:00:00Z`),
  );

/**
 * A target's progress in words: "34 of 50 so far, Nov 1 – 15. 30 by now keeps it on pace." The
 * status itself is the badge; this says the numbers behind it.
 */
export function describeProgress(
  view:
    | {
        kind: "measured";
        span: { from: string; to: string; ongoing?: boolean };
        measured: { from: string; to: string } | null;
        actual: string | null;
        value: string;
        cumulative: boolean;
        progress: { status: TargetStatus; expected: number | null };
      }
    | { kind: "unmeasured"; reason: keyof typeof UNMEASURED }
    | { kind: "unmeasured"; reason: "source_required"; sources: string[] }
    | {
        kind: "unmeasured";
        reason: "data_retention";
        months: number;
        removedBefore: string;
        whole: boolean;
      },
  t: { metricKey: string },
  currency: string,
  locale?: string,
  names?: MetricNames,
): string {
  if (view.kind === "unmeasured") {
    if (view.reason === "source_required") return sourceRequiredText(view.sources, locale);
    if (view.reason !== "data_retention") return UNMEASURED[view.reason];
    return view.whole
      ? `${removedLabel(view.months)}.`
      : `Days before ${dayText(view.removedBefore, locale)} were removed by the data retention setting (${view.months} months), so this period can't be judged.`;
  }
  const unit = unitOf(t.metricKey, names);
  return describeMeasured(view, t.metricKey, unit, currency, locale, names);
}

function describeMeasured(
  view: {
    span: { from: string; to: string; ongoing?: boolean };
    measured: { from: string; to: string } | null;
    actual: string | null;
    value: string;
    cumulative: boolean;
    progress: { status: TargetStatus; expected: number | null };
  },
  metricKey: string,
  unit: ValueUnit,
  currency: string,
  locale?: string,
  names?: MetricNames,
): string {
  const t = { metricKey };
  const fmt = (v: string | number) => formatValue(v, { unit, currency, locale }) ?? String(v);
  if (!view.measured) return `Starts ${spanText(view.span.from, view.span.from, locale)}.`;
  const days = spanText(view.measured.from, view.measured.to, locale);
  if (view.actual === null) return `No data for ${days}.`;
  const target = targetValue(t.metricKey, view.value, currency, locale, names);
  const finished = view.measured.to === view.span.to && !view.span.ongoing;
  if (!view.cumulative) return `${fmt(view.actual)} against ${target}, ${days}.`;
  if (finished) return `${fmt(view.actual)} of ${target}, ${days}.`;
  const pace =
    view.progress.expected === null ? "" : ` ${fmt(view.progress.expected)} by now is on pace.`;
  return `${fmt(view.actual)} of ${target} so far, ${days}.${pace}`;
}
