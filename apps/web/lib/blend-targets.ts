// Accepting a blend Backcast offered points the targets that waited for it at it (ADR 0042,
// Migration: "until the team accepts the offered blend (the target then reads it)"). Runs in the
// accepting member's transaction, inside one workspace, under RLS.
import type { OfferReplaces } from "@backcast/core";
import type { ScopedTx } from "@backcast/db";
import { listTargets, pointTargetsAt } from "@backcast/goals";
import { blendTemplate, brandBareKeyReads } from "@backcast/semantic";

/**
 * Points the brand's targets on the total an accepted offer stands in for at the blend, while that
 * bare key reads more than one of the brand's sources, so those targets are unmeasured with
 * `source_required`: the metric the migration recorded it replaces (`replaces`, under its revenue
 * scope), or the one a ready-made template stands for (`standsFor`: `spend`, whole-store `roas`,
 * `cost_per_order`, on net sales, as the template reads them). Only engagement targets that read
 * the whole brand: one on an engagement's efforts, or on another scope or basis, measures
 * something else and stays. Each move is logged as the member's. Returns the ids it moved.
 */
export async function pointTargetsAtAcceptedBlend(
  tx: ScopedTx,
  brandId: string,
  offer: { templateKey: string | null; key: string; replaces?: OfferReplaces | null },
  today: string,
  userId: string,
): Promise<string[]> {
  const template = offer.templateKey ? blendTemplate(offer.templateKey) : undefined;
  const metric = offer.replaces?.metric ?? template?.standsFor;
  if (!metric) return [];
  const scope = offer.replaces?.revenue_scope ?? "whole_store";
  if ((await brandBareKeyReads(tx, brandId, metric, scope)).length < 2) return [];
  const waiting = (await listTargets(tx, brandId, { reader: "internal", day: today })).filter(
    (t) =>
      t.metricKey === metric &&
      t.engagementId !== null &&
      t.reads === "brand" &&
      (t.revenueScope ?? "whole_store") === scope &&
      (!template || t.revenueBasis === null || t.revenueBasis === "net"),
  );
  return pointTargetsAt(
    tx,
    brandId,
    waiting.map((t) => t.id),
    `blend.${offer.key}`,
    userId,
  );
}
