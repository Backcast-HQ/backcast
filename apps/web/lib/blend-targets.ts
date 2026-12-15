// Accepting a ready-made blend points the targets that waited for it at it (ADR 0042, Migration:
// "until the team accepts the offered blend (the target then reads it)"). Runs in the accepting
// member's transaction, inside one workspace, under RLS.
import type { ScopedTx } from "@backcast/db";
import { listTargets, pointTargetsAt } from "@backcast/goals";
import { blendTemplate, brandBareKeyReads } from "@backcast/semantic";

/**
 * Points the brand's targets on the total an accepted ready-made blend stands for (`standsFor`:
 * `spend`, whole-store `roas`, `cost_per_order`) at the blend, while that bare key reads more than
 * one of the brand's sources, so those targets are unmeasured with `source_required`. Only
 * engagement targets that read the whole brand, on the whole store and its net sales, as the
 * template reads them: a target on attributed or gross revenue, or on an engagement's efforts,
 * measures something else and stays. Returns the ids it moved.
 */
export async function pointTargetsAtAcceptedBlend(
  tx: ScopedTx,
  brandId: string,
  offer: { templateKey: string | null; key: string },
  today: string,
  userId: string,
): Promise<string[]> {
  const metric = offer.templateKey ? blendTemplate(offer.templateKey)?.standsFor : undefined;
  if (!metric) return [];
  if ((await brandBareKeyReads(tx, brandId, metric)).length < 2) return [];
  const waiting = (await listTargets(tx, brandId, { reader: "internal", day: today })).filter(
    (t) =>
      t.metricKey === metric &&
      t.engagementId !== null &&
      t.reads === "brand" &&
      (t.revenueScope === null || t.revenueScope === "whole_store") &&
      (t.revenueBasis === null || t.revenueBasis === "net"),
  );
  return pointTargetsAt(
    tx,
    brandId,
    waiting.map((t) => t.id),
    `blend.${offer.key}`,
    userId,
  );
}
