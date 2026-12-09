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
import { formatValue } from "@backcast/ui";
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
    clientId: z.uuid(),
    engagementId: z.uuid().optional(),
    effortId: z.uuid().optional(),
    metricKey: z.string().refine((k) => getMetric(k) !== undefined, "Pick a metric from the list."),
    rule: z.enum(TARGET_RULES, "Pick a rule."),
    period: z.enum(TARGET_PERIODS, "Pick a period."),
    value: targetValueField,
    validFrom: z.iso.date("Enter the day the target starts."),
    visibility: z.enum(TARGET_VISIBILITIES),
    // A checkbox: present when ticked.
    clientSees: z.literal("yes").optional(),
    isPrimary: z.literal("yes").optional(),
    reads: z.enum(TARGET_READS).optional(),
  })
  .refine((f) => (f.engagementId === undefined) !== (f.effortId === undefined), {
    message: "That request wasn't understood. Reload the page.",
  })
  .refine((f) => f.visibility === "internal" || f.clientSees === "yes", {
    message: "Tick the box to confirm the client will see this target.",
  });

/** The first problem with a form, in words. */
export function firstProblem(error: z.ZodError): string {
  return error.issues[0]?.message ?? "That request wasn't understood. Reload the page.";
}
