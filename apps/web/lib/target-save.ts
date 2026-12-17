// The target form's save (ADR 0011), shared by Add target, accepting an AI draft of a target and
// the draft tool's trial save (ADR 0037), so a draft passes exactly the checks the form's save
// makes. Runs in the caller's transaction, after its role check.
import "server-only";
import { isCustomMetricQueryKey, PickedMetricKey } from "@backcast/core";
import { listCustomMetrics, type ScopedTx } from "@backcast/db";
import { createTarget, GoalRuleError } from "@backcast/goals";
import { brandPickedMetrics } from "@backcast/semantic";
import type { z } from "zod";
import type { newTargetForm } from "./targets.ts";

export type NewTargetForm = z.infer<typeof newTargetForm>;

/**
 * Adds a target to an engagement or an effort, as the form sent it, and returns its id. The
 * metric must be in the catalog with its source, one of the brand's custom metrics that isn't
 * archived, or a field one of its connections picked (ADR 0042, 0044).
 */
export async function saveNewTarget(
  tx: ScopedTx,
  who: { workspaceId: string; userId: string },
  f: NewTargetForm,
): Promise<string> {
  // A custom metric must be the brand's own and not archived (ADR 0044): archived ones leave the
  // pickers.
  if (isCustomMetricQueryKey(f.metricKey)) {
    const own = await listCustomMetrics(tx, f.brandId);
    if (!own.some((m) => m.queryKey === f.metricKey)) {
      throw new GoalRuleError("pick a metric from the list");
    }
  }
  // A picked field must be one the brand's connections in reports picked.
  if (PickedMetricKey.safeParse(f.metricKey).success) {
    const picked = await brandPickedMetrics(tx, f.brandId);
    if (!picked.some((p) => p.key === f.metricKey)) {
      throw new GoalRuleError("pick a metric from the list");
    }
  }
  return createTarget(tx, {
    workspaceId: who.workspaceId,
    brandId: f.brandId,
    ...(f.engagementId ? { engagementId: f.engagementId, reads: f.reads ?? "brand" } : {}),
    ...(f.effortId ? { effortId: f.effortId } : {}),
    metricKey: f.metricKey,
    rule: f.rule,
    period: f.period,
    value: f.value,
    validFrom: f.validFrom,
    visibility: f.visibility,
    createdBy: who.userId,
    isPrimary: f.isPrimary === "yes",
  });
}
