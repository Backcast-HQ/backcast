// A custom metric draft (ADR 0037) as the Fields page opens it: the person's own open draft, its
// metric to fill the builder with, its summary, who made it, and the numbers the check flagged.
import type { AiDraftFlag, CustomMetricInput } from "@backcast/core";
import { asPerson, openAiDraft, type AiDraftRecord, type ScopedTx } from "@backcast/db";

export interface MetricDraftView {
  id: string;
  metric: CustomMetricInput;
  /** The model's words: data, shown as plain text. */
  summary: string;
  /** Who made it, as the banner says: "AI draft by <model>", or the MCP client as it reported. */
  by: string;
  flags: AiDraftFlag[];
}

/** The banner's words for who made a draft. */
export function draftBy(d: Pick<AiDraftRecord, "source" | "model" | "clientName">): string {
  if (d.source === "assistant") return `AI draft by ${d.model ?? "the assistant"}`;
  return d.clientName
    ? `AI draft from ${d.clientName} (as the MCP client named itself)`
    : "AI draft from an MCP client";
}

/**
 * The person's open custom metric draft on the brand, or `gone` when the id names none they can
 * open: accepted, discarded, expired, someone else's, or another brand's.
 */
export async function loadMetricDraft(
  tx: ScopedTx,
  userId: string,
  brandId: string,
  draftId: string,
): Promise<MetricDraftView | "gone"> {
  const draft = await asPerson(tx, userId, (p) =>
    openAiDraft(p, draftId, { userId, brandId, kind: "custom_metric" }),
  );
  if (!draft) return "gone";
  return {
    id: draft.id,
    metric: draft.payload,
    summary: draft.summary,
    by: draftBy(draft),
    flags: draft.checks.flagged,
  };
}

/** A value with its object keys in order, so two equal metrics stringify the same. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, ordered(v)]),
    );
  }
  return value;
}

/** Whether the person saved the draft as it was drafted, or changed it first. */
export function sameMetric(a: CustomMetricInput, b: CustomMetricInput): boolean {
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}
