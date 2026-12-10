// How targets read (ADR 0011): the rule, the period and the value in words, and the form's checks.
// Pure, so it's tested without a database.
import {
  TARGET_PERIODS,
  TARGET_READS,
  TARGET_RULES,
  TARGET_VISIBILITIES,
  type TargetPeriod,
  type TargetRule,
} from "@backcast/db";
import { getMetric, METRICS } from "@backcast/semantic";
import type { TargetStatus } from "@backcast/goals";
import { formatValue, type BadgeTone, type ValueUnit } from "@backcast/ui";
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
  metrics: METRICS.map((m) => ({ value: m.key, label: m.label })),
  rules: TARGET_RULES.map((r) => ({ value: r, label: RULE_LABELS[r] })),
  periods: TARGET_PERIODS.map((p) => ({
    value: p,
    label: PERIOD_LABELS[p].charAt(0).toUpperCase() + PERIOD_LABELS[p].slice(1),
  })),
};

/** A metric's name, or its key if the catalog has dropped it. */
export function metricLabel(key: string): string {
  return getMetric(key)?.label ?? key;
}

/** A target's value as the metric shows it: "$25,000", "2.50%", "4.00×", "1,200". */
export function targetValue(metricKey: string, value: string, currency: string, locale?: string) {
  const unit = getMetric(metricKey)?.unit ?? "count";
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
): string {
  const metric = metricLabel(t.metricKey).toLowerCase();
  // A target whose first value starts later has no value today.
  if (t.value === null)
    return `${RULE_LABELS[t.rule]} a ${metric} target ${PERIOD_LABELS[t.period]}, from a later day`;
  const value = targetValue(t.metricKey, t.value, currency, locale);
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

/** The new-target form, checked on the server: the metric must be in the catalog. */
export const newTargetForm = z
  .object({
    slug: z.string().min(1),
    brandId: z.uuid(),
    engagementId: z.uuid().optional(),
    effortId: z.uuid().optional(),
    metricKey: z.string().refine((k) => getMetric(k) !== undefined, "Pick a metric from the list."),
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
  "efforts" | "no_value" | "no_span" | "no_source" | "unanswerable",
  string
> = {
  efforts: "Progress on efforts isn't measured yet.",
  no_value: "No value in force for this period.",
  no_span: "Not running today.",
  no_source: "This metric has no source yet.",
  unanswerable: "Backcast can't measure this target, for its metric or its dates.",
};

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
        removed?: { months: number; removedBefore: string };
      }
    | { kind: "unmeasured"; reason: keyof typeof UNMEASURED }
    | { kind: "unmeasured"; reason: "data_retention"; months: number },
  t: { metricKey: string },
  currency: string,
  locale?: string,
): string {
  if (view.kind === "unmeasured") {
    return view.reason === "data_retention"
      ? `${removedLabel(view.months)}.`
      : UNMEASURED[view.reason];
  }
  const unit = getMetric(t.metricKey)?.unit ?? "count";
  // A span that reaches back past the data retention setting counts only the days kept.
  const cut = view.removed
    ? ` Days before ${dayText(view.removed.removedBefore, locale)} were removed by your data retention setting (${view.removed.months} months), so they aren't counted.`
    : "";
  return describeMeasured(view, t.metricKey, unit, currency, locale) + cut;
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
): string {
  const t = { metricKey };
  const fmt = (v: string | number) => formatValue(v, { unit, currency, locale }) ?? String(v);
  if (!view.measured) return `Starts ${spanText(view.span.from, view.span.from, locale)}.`;
  const days = spanText(view.measured.from, view.measured.to, locale);
  if (view.actual === null) return `No data for ${days}.`;
  const target = targetValue(t.metricKey, view.value, currency, locale);
  const finished = view.measured.to === view.span.to && !view.span.ongoing;
  if (!view.cumulative) return `${fmt(view.actual)} against ${target}, ${days}.`;
  if (finished) return `${fmt(view.actual)} of ${target}, ${days}.`;
  const pace =
    view.progress.expected === null ? "" : ` ${fmt(view.progress.expected)} by now is on pace.`;
  return `${fmt(view.actual)} of ${target} so far, ${days}.${pace}`;
}
