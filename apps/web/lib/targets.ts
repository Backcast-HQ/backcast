// How targets read (ADR 0011): the rule, the period and the value in words, and the form's checks.
// Pure, so it's tested without a database. By source (ADR 0042), a target names its
// one source ("spend from Meta Ads") or a team's custom metric, by the names the caller loads for
// it.
import { isCustomMetricQueryKey, MetricKey, PickedMetricKey } from "@backcast/core";
import { TARGET_PERIODS, TARGET_READS, TARGET_RULES, TARGET_VISIBILITIES } from "@backcast/db";
import {
  effortSources,
  isRate,
  LISTED_METRICS,
  parseSourcedKey,
  sourcedKeyProblem,
} from "@backcast/semantic";
import type { TargetStatus } from "@backcast/goals";
import { type BadgeTone } from "@backcast/ui";
import { PERIOD_LABELS, RULE_LABELS } from "@backcast/report-run";
import { z } from "zod";

export {
  PERIOD_LABELS,
  RULE_LABELS,
  describeProgress,
  describeTarget,
  metricLabel,
  partsText,
  sourceRequiredText,
  targetChangeText,
  targetValue,
} from "@backcast/report-run";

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
 * Whether a new target may name this key (ADR 0042): a metric with its one source the catalog has
 * (`spend@meta-ads`, a sheet's column on its connection) or a custom metric (which the caller
 * checks is the brand's): never a bare key, which adds every source the brand has.
 */
export function targetKeyAllowed(key: string): boolean {
  // A team's custom metric or a field a connection picked (ADR 0044); the caller checks it's the
  // brand's own.
  if (isCustomMetricQueryKey(key) || PickedMetricKey.safeParse(key).success) return true;
  const parsed = parseSourcedKey(key);
  if (!parsed || !MetricKey.safeParse(key).success || sourcedKeyProblem(key) !== null) {
    return false;
  }
  return parsed.metric.startsWith("custom.") || LISTED_METRICS.some((m) => m.key === parsed.metric);
}

/**
 * Whether a target on efforts may name this key (ADR 0042, item 64): a metric their campaigns,
 * sends and flows report, on one of the sources it's read from for an effort, or across their
 * platforms, the bare key (the efforts' own, never refused as `source_required`). Never a
 * store-wide metric, and never a team's custom metric: it's the brand's, read from any campaigns.
 */
export function effortKeyAllowed(key: string): boolean {
  const parsed = parseSourcedKey(key);
  if (parsed) {
    return (
      LISTED_METRICS.some((m) => m.key === parsed.metric) &&
      effortSources(parsed.metric).includes(parsed.source)
    );
  }
  const metric = LISTED_METRICS.find((m) => m.key === key);
  if (!metric || effortSources(key).length === 0) return false;
  // Across platforms, a paired rate can't be added up (ADR 0042, item 46).
  return !(isRate(metric) && (metric.pairedOn || metric.pairedRows));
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
