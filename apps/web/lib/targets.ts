// How targets read (ADR 0011): the rule, the period and the value in words, and the form's checks.
// Pure, so it's tested without a database. With sourced metrics on (ADR 0042), a target names its
// one source ("spend from Meta Ads") or a team's blend, by the names the caller loads for it.
import {
  customMetricsEnabled,
  isBlendKey,
  isCustomMetricQueryKey,
  MetricKey,
  PickedMetricKey,
  sourceFieldsEnabled,
  sourcedMetricsEnabled,
  type TargetChangeDetail,
} from "@backcast/core";
import {
  TARGET_PERIODS,
  TARGET_READS,
  TARGET_RULES,
  TARGET_VISIBILITIES,
  type TargetPeriod,
  type TargetRule,
} from "@backcast/db";
import {
  effortSources,
  getMetric,
  isRate,
  LISTED_METRICS,
  parseSourcedKey,
  sourcedKeyProblem,
} from "@backcast/semantic";
import type { TargetStatus } from "@backcast/goals";
import { formatValue, type BadgeTone, type ValueUnit } from "@backcast/ui";
import { providerName } from "./connections.ts";
import { EFFORT_METRICS_NOTE } from "./effort-note.ts";
import { inSentence } from "./labels.ts";
import { metricInfo, type MetricNames } from "./report-view.ts";
import { dayText, removedLabel } from "./retention.ts";
import { z } from "zod";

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

/** The new-target form's lists: the catalog's metrics, the rules and the periods. */
export const TARGET_CHOICES = {
  metrics: LISTED_METRICS.map((m) => ({ value: m.key, label: m.label })),
  rules: TARGET_RULES.map((r) => ({ value: r, label: RULE_LABELS[r] })),
  periods: TARGET_PERIODS.map((p) => ({
    value: p,
    label: PERIOD_LABELS[p].charAt(0).toUpperCase() + PERIOD_LABELS[p].slice(1),
  })),
};

/**
 * A metric's name, or its key if the catalog has dropped it. A sourced key says its source
 * ("Spend · Meta Ads"), and a blend or a sheet's column is named from `names` (ADR 0042).
 */
export function metricLabel(key: string, names?: MetricNames): string {
  if (!isBlendKey(key) && !parseSourcedKey(key)) return getMetric(key)?.label ?? key;
  return metricInfo(key, undefined, names).label;
}

/**
 * Whether a target reads a blend, which carries the blend mark wherever it shows: a team's, or
 * efforts' own across their platforms (ADR 0042, item 62), a bare key measured with more than one
 * part.
 */
export const isBlendTarget = (
  key: string,
  view?: { kind: string; parts?: readonly unknown[] },
): boolean =>
  isBlendKey(key) ||
  (!parseSourcedKey(key) && view?.kind === "measured" && (view.parts?.length ?? 0) > 1);

/** The unit a target's metric is in: a sourced key's catalog metric's, a blend's from its parts. */
const unitOf = (key: string, names?: MetricNames): ValueUnit =>
  isBlendKey(key) || parseSourcedKey(key)
    ? metricInfo(key, undefined, names).unit
    : (getMetric(key)?.unit ?? "count");

/** A target's metric inside a sentence: "revenue", "spend from Meta Ads", or a blend's label. */
function metricInSentence(key: string, names?: MetricNames): string {
  if (isBlendKey(key)) return metricLabel(key, names);
  if (!parseSourcedKey(key)) return metricLabel(key).toLowerCase();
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

/**
 * A target's value as typed: a plain decimal with a point. Spaces are dropped, and commas only
 * where they group thousands ("25,000"): a decimal comma ("2,5") is refused rather than read as 25.
 */
export const targetValueField = z
  .string()
  .transform((v) => v.replace(/\s/g, ""))
  .refine(
    (v) => !v.includes(",") || /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v),
    "Use a point for decimals, such as 2.5.",
  )
  .transform((v) => v.replace(/,/g, ""))
  .pipe(
    z.string().regex(/^-?\d{1,18}(\.\d{1,6})?$/, "Enter the value as a number, such as 25000."),
  );

/**
 * Whether a new target may name this key. With sourced metrics off, a catalog metric. With them
 * on (ADR 0042), a metric with its one source the catalog has (`spend@meta-ads`, a sheet's column
 * on its connection) or a blend (`blend.<key>`, which the caller checks is the brand's): never a
 * bare key, which adds every source the brand has.
 */
export function targetKeyAllowed(key: string, sourced = sourcedMetricsEnabled()): boolean {
  if (!sourced) return LISTED_METRICS.some((m) => m.key === key);
  if (isBlendKey(key)) return true;
  // A team's custom metric (ADR 0044), with its flag; the caller checks it's the brand's own.
  if (isCustomMetricQueryKey(key)) return customMetricsEnabled();
  // A field a connection picked (ADR 0044), with its flag; the caller checks the brand picked it.
  if (PickedMetricKey.safeParse(key).success) return sourceFieldsEnabled();
  const parsed = parseSourcedKey(key);
  if (!parsed || !MetricKey.safeParse(key).success || sourcedKeyProblem(key) !== null) {
    return false;
  }
  return parsed.metric.startsWith("custom.") || LISTED_METRICS.some((m) => m.key === parsed.metric);
}

/**
 * Whether a target on efforts may name this key (ADR 0042, item 64): a metric their campaigns,
 * sends and flows report, on one of the sources it's read from for an effort, or with sourced
 * metrics off or across their platforms, the bare key (the efforts' own). Never a store-wide
 * metric, and never a team's blend: a blend is the brand's, read from any campaigns.
 */
export function effortKeyAllowed(key: string, sourced = sourcedMetricsEnabled()): boolean {
  const parsed = parseSourcedKey(key);
  if (parsed) {
    return (
      sourced &&
      LISTED_METRICS.some((m) => m.key === parsed.metric) &&
      effortSources(parsed.metric).includes(parsed.source)
    );
  }
  const metric = LISTED_METRICS.find((m) => m.key === key);
  if (!metric || effortSources(key).length === 0) return false;
  // Across platforms, a paired rate can't be added up (ADR 0042, item 46).
  return !sourced || !(isRate(metric) && (metric.pairedOn || metric.pairedRows));
}

/** The new-target form, checked on the server: the metric must be one a target may name. */
export const newTargetForm = z
  .object({
    slug: z.string().min(1),
    brandId: z.uuid(),
    engagementId: z.uuid().optional(),
    effortId: z.uuid().optional(),
    metricKey: z.string(),
    rule: z.enum(TARGET_RULES, "Pick a rule."),
    period: z.enum(TARGET_PERIODS, "Pick a period."),
    value: targetValueField,
    validFrom: z.iso.date("Enter the day the target starts."),
    visibility: z.enum(TARGET_VISIBILITIES),
    // A checkbox: present when ticked.
    confirmShare: z.literal("yes").optional(),
    isPrimary: z.literal("yes").optional(),
    reads: z.enum(TARGET_READS).optional(),
  })
  .refine(
    (f) =>
      f.effortId !== undefined || f.reads === "efforts"
        ? effortKeyAllowed(f.metricKey)
        : targetKeyAllowed(f.metricKey),
    { message: "Pick a metric from the list.", path: ["metricKey"] },
  )
  .refine((f) => (f.engagementId === undefined) !== (f.effortId === undefined), {
    message: "That request wasn't understood. Reload the page.",
  })
  .refine((f) => f.visibility === "internal" || f.confirmShare === "yes", {
    message: "Tick the box to confirm this target will be shared.",
  });

/** The first problem with a form, in words. */
export function firstProblem(error: z.ZodError): string {
  return error.issues[0]?.message ?? "That request wasn't understood. Reload the page.";
}

export const STATUS_LABELS: Record<TargetStatus, { label: string; tone: BadgeTone }> = {
  met: { label: "Met", tone: "success" },
  missed: { label: "Missed", tone: "danger" },
  on_track: { label: "On track", tone: "success" },
  off_track: { label: "Off track", tone: "warning" },
  no_data: { label: "No data yet", tone: "neutral" },
};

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
 * itself when the move to sources did, or a member when they accepted a blend.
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
      return `${who} pointed it at the blend ${label(detail.to)}.`;
    case "waiting":
      return `${who} found it added ${listWords([...new Set(detail.sources.map(sourceWords))], locale)} together, so it waits for your team to accept a blend or set it on one source.`;
    case "effort":
      return `${who} found its effort's campaigns on ${listWords(detail.sources.map(sourceWords), locale)}: the effort is your team's own blend of them.`;
  }
}

/**
 * Why a target on a bare key isn't measured with sourced metrics on (ADR 0042): it read several
 * sources added together, which only a team's blend may do.
 */
export function sourceRequiredText(sources: readonly string[], locale?: string): string {
  const names = [...new Set(sources.map(sourceWords))];
  return `This read ${listWords(names, locale)} added together. Backcast doesn't add sources on its own: accept a blend on the Fields page to keep the total, or set this target on one source.`;
}

/**
 * A blend target's parts in words, each with its value over the same days: "Spend · Google Ads
 * $1,200, Spend · Meta Ads no data". Null for a target that isn't a blend's.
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
