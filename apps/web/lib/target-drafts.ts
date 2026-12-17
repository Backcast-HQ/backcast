// A target draft (ADR 0037) as the engagement page opens it: the person's own open draft, the
// target form's values to fill it with, who made it, its summary, the numbers the check flagged,
// and the metric's actual value over its last complete period, beside the proposed one.
import type { AiDraftFlag, TargetDraft } from "@backcast/core";
import { asPerson, openAiDraft, type ScopedTx } from "@backcast/db";
import { addDays, listEngagements, type TargetSummary } from "@backcast/goals";
import { draftBy } from "./metric-drafts.ts";
import type { MetricNames } from "./report-view.ts";
import type { NewTargetForm } from "./target-save.ts";
import { describeProgress, PERIOD_LABELS } from "./targets.ts";

export interface TargetDraftView {
  id: string;
  draft: TargetDraft;
  /** The model's words: data, shown as plain text. */
  summary: string;
  by: string;
  flags: AiDraftFlag[];
}

/**
 * The person's open target draft on the brand, or `gone` when the id names none they can open:
 * accepted, discarded, expired, someone else's, another brand's, or on an engagement that's since
 * gone or been archived.
 */
export async function loadTargetDraft(
  tx: ScopedTx,
  userId: string,
  brandId: string,
  draftId: string,
): Promise<TargetDraftView | "gone"> {
  const draft = await asPerson(tx, userId, (p) =>
    openAiDraft(p, draftId, { userId, brandId, kind: "target" }),
  );
  if (!draft) return "gone";
  const engagement = (await listEngagements(tx, brandId)).find(
    (e) => e.id === draft.payload.engagement_id,
  );
  if (!engagement || engagement.status === "archived") return "gone";
  return {
    id: draft.id,
    draft: draft.payload,
    summary: draft.summary,
    by: draftBy(draft),
    flags: draft.checks.flagged,
  };
}

/** The target form's fields as the draft fills them: the form's own names and values. */
export function targetDraftValues(d: TargetDraft): Record<string, string> {
  return {
    reads: d.reads,
    metricKey: d.metric_key,
    rule: d.rule,
    period: d.period,
    value: d.value,
    validFrom: d.valid_from,
    visibility: d.visibility,
    ...(d.primary ? { isPrimary: "yes" } : {}),
  };
}

/** Whether the person accepted the draft as it was drafted, or changed it first. */
export function sameTargetDraft(d: TargetDraft, f: NewTargetForm): boolean {
  return (
    d.engagement_id === f.engagementId &&
    d.reads === (f.reads ?? "brand") &&
    d.metric_key === f.metricKey &&
    d.rule === f.rule &&
    d.period === f.period &&
    Number(d.value) === Number(f.value) &&
    d.valid_from === f.validFrom &&
    d.visibility === f.visibility &&
    d.primary === (f.isPrimary === "yes")
  );
}

/**
 * The last complete period before `today` a draft's target is judged over: the previous month
 * or quarter, and for a target over its whole run, the previous month. `asOf` is its last day.
 */
export function lastCompletePeriod(
  period: TargetDraft["period"],
  today: string,
): { period: "month" | "quarter"; asOf: string; words: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (period === "quarter") {
    const first = m - ((m - 1) % 3);
    const start = `${y}-${String(first).padStart(2, "0")}-01`;
    return { period: "quarter", asOf: addDays(start, -1), words: "Last quarter" };
  }
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  return { period: "month", asOf: addDays(start, -1), words: "Last month" };
}

/**
 * The words beside the proposed value: what the metric did over the last complete period,
 * measured as a target would be ("Last month: $8,200 of $10,000, Nov 1 – 30."). `measure` is
 * `loadTargetProgress`, passed in so this stays testable without a database.
 */
export async function lastPeriodText(
  draft: TargetDraft,
  today: string,
  measure: (
    target: TargetSummary,
    history: { value: string; validFrom: string; validTo: null }[],
    asOf: string,
  ) => Promise<Parameters<typeof describeProgress>[0] | undefined>,
  currency: string,
  locale?: string,
  names?: MetricNames,
): Promise<string> {
  const last = lastCompletePeriod(draft.period, today);
  const target: TargetSummary = {
    id: "draft",
    engagementId: draft.engagement_id,
    effortId: null,
    metricKey: draft.metric_key,
    rule: draft.rule,
    period: last.period,
    visibility: "internal",
    reads: draft.reads,
    isPrimary: false,
    revenueScope: null,
    revenueBasis: null,
    value: draft.value,
    validFrom: "2000-01-01",
  };
  const view = await measure(
    target,
    [{ value: draft.value, validFrom: "2000-01-01", validTo: null }],
    last.asOf,
  );
  if (!view) return `${last.words}: not measured.`;
  const text = describeProgress(view, target, currency, locale, names);
  const note =
    draft.period === "whole" ? ` It's judged ${PERIOD_LABELS.whole}; this is one month.` : "";
  return `${last.words}: ${text}${note}`;
}
