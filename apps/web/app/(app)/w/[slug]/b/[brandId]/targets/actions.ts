"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  BLEND_KEY_PREFIX,
  isBlendKey,
  isCustomMetricQueryKey,
  PickedMetricKey,
} from "@backcast/core";
import { listBlends, listCustomMetrics } from "@backcast/db";
import { brandPickedMetrics } from "@backcast/semantic";
import {
  createTarget,
  deleteTarget,
  GoalRuleError,
  setTargetValue,
  setTargetVisibility,
} from "@backcast/goals";
import { z } from "zod";
import { changeGoals, type GoalFormState } from "../../../../../../../lib/goal-change.ts";
import { firstProblem, newTargetForm, targetValueField } from "../../../../../../../lib/targets.ts";

const target = { slug: z.string().min(1), brandId: z.uuid(), targetId: z.uuid() };
const UNCLEAR = "That request wasn't understood. Reload the page.";

/**
 * Adds a target to an engagement or an effort. The metric must be in the catalog, or with sourced
 * metrics on (ADR 0042) a metric with its source or one of the brand's blends.
 */
export const addTarget = workspaceAction(
  asError,
  async function addTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const values = Object.fromEntries(
      [...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    const parsed = newTargetForm.safeParse(values);
    if (!parsed.success) return { error: firstProblem(parsed.error), values };
    const f = parsed.data;
    const result = await changeGoals(f, async (tx, ctx) => {
      // A blend must be the brand's own and not archived: archived blends leave the pickers.
      if (isBlendKey(f.metricKey)) {
        const own = await listBlends(tx, f.brandId);
        if (!own.some((b) => `${BLEND_KEY_PREFIX}${b.key}` === f.metricKey)) {
          throw new GoalRuleError("pick a metric from the list");
        }
      }
      // So must a custom metric (ADR 0044): archived ones leave the pickers too.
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
      await createTarget(tx, {
        workspaceId: ctx.workspace.id,
        brandId: f.brandId,
        ...(f.engagementId ? { engagementId: f.engagementId, reads: f.reads ?? "brand" } : {}),
        ...(f.effortId ? { effortId: f.effortId } : {}),
        metricKey: f.metricKey,
        rule: f.rule,
        period: f.period,
        value: f.value,
        validFrom: f.validFrom,
        visibility: f.visibility,
        createdBy: ctx.user.id,
        isPrimary: f.isPrimary === "yes",
      });
      return "Target added.";
    });
    return result.error ? { ...result, values } : result;
  },
  { operateAs: "write" },
);

/** Changes a target's value from a day on; the earlier value stays in its history. */
export const changeTargetValue = workspaceAction(
  asError,
  async function changeTargetValue(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const values = { value: String(form.get("value") ?? ""), from: String(form.get("from") ?? "") };
    const parsed = z
      .object({
        ...target,
        value: targetValueField,
        from: z.iso.date("Enter the day the new value starts."),
      })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: firstProblem(parsed.error), values };
    const { targetId, value, from, ...where } = parsed.data;
    const result = await changeGoals(where, async (tx) => {
      await setTargetValue(tx, where.brandId, targetId, value, from);
      return "Value changed.";
    });
    return result.error ? { ...result, values } : result;
  },
  { operateAs: "write" },
);

/**
 * Shares a target, or makes it internal again. Sharing it needs the box ticked that says it will
 * be shared: it is never a side effect (ADR 0011, 0012).
 */
export const shareTarget = workspaceAction(
  asError,
  async function shareTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const parsed = z
      .object({
        ...target,
        visibility: z.enum(["internal", "shared"]),
        confirmShare: z.literal("yes").optional(),
      })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: UNCLEAR };
    const { targetId, visibility, confirmShare, ...where } = parsed.data;
    if (visibility === "shared" && confirmShare !== "yes") {
      return { error: "Tick the box to confirm this target will be shared." };
    }
    return changeGoals(where, async (tx, ctx) => {
      await setTargetVisibility(tx, where.brandId, targetId, visibility, ctx.user.id);
      return visibility === "shared" ? "It's shared now." : "It's internal now.";
    });
  },
);

/** Deletes a target and its history. */
export const removeTarget = workspaceAction(
  asError,
  async function removeTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const parsed = z
      .object({ ...target, sure: z.literal("yes").optional() })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: UNCLEAR };
    const { targetId, sure, ...where } = parsed.data;
    if (sure !== "yes") return { error: "Tick the box to confirm the delete." };
    return changeGoals(where, async (tx) => {
      await deleteTarget(tx, where.brandId, targetId);
      return "Target deleted.";
    });
  },
);
