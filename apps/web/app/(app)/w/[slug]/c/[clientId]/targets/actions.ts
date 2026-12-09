"use server";

import {
  createTarget,
  deleteTarget,
  GoalNotFoundError,
  listEfforts,
  listEngagements,
  setTargetValue,
  setTargetVisibility,
} from "@backcast/goals";
import { z } from "zod";
import { changeGoals, type GoalFormState } from "../../../../../../../lib/goal-change.ts";
import { firstProblem, newTargetForm, targetValueField } from "../../../../../../../lib/targets.ts";

const target = { slug: z.string().min(1), clientId: z.uuid(), targetId: z.uuid() };
const UNCLEAR = "That request wasn't understood. Reload the page.";

/** Adds a target to an engagement or an effort. The metric must be in the catalog. */
export async function addTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
  const values = Object.fromEntries(
    [...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const parsed = newTargetForm.safeParse(values);
  if (!parsed.success) return { error: firstProblem(parsed.error), values };
  const f = parsed.data;
  const result = await changeGoals(f, async (tx, ctx) => {
    // The engagement or effort must be this client's and still there; otherwise the database's
    // own check would fail the request with an error page instead of a message.
    const found = f.engagementId
      ? (await listEngagements(tx, f.clientId)).some((e) => e.id === f.engagementId)
      : (await listEfforts(tx, f.clientId, { status: "active", limit: 10_000 })).some(
          (e) => e.id === f.effortId,
        );
    if (!found) throw new GoalNotFoundError("no such engagement or effort");
    await createTarget(tx, {
      workspaceId: ctx.workspace.id,
      clientId: f.clientId,
      ...(f.engagementId ? { engagementId: f.engagementId, reads: f.reads ?? "client" } : {}),
      ...(f.effortId ? { effortId: f.effortId } : {}),
      metricKey: f.metricKey,
      rule: f.rule,
      period: f.period,
      value: f.value,
      validFrom: f.validFrom,
      visibility: f.visibility,
      isPrimary: f.isPrimary === "yes",
    });
    return "Target added.";
  });
  return result.error ? { ...result, values } : result;
}

/** Changes a target's value from a day on; the earlier value stays in its history. */
export async function changeTargetValue(_: GoalFormState, form: FormData): Promise<GoalFormState> {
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
    await setTargetValue(tx, where.clientId, targetId, value, from);
    return "Value changed.";
  });
  return result.error ? { ...result, values } : result;
}

/**
 * Shows a target to the client, or makes it internal again. Showing it needs the box ticked that
 * says the client will see it: it is never a side effect (ADR 0011).
 */
export async function shareTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
  const parsed = z
    .object({
      ...target,
      visibility: z.enum(["internal", "client"]),
      clientSees: z.literal("yes").optional(),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: UNCLEAR };
  const { targetId, visibility, clientSees, ...where } = parsed.data;
  if (visibility === "client" && clientSees !== "yes") {
    return { error: "Tick the box to confirm the client will see this target." };
  }
  return changeGoals(where, async (tx, ctx) => {
    await setTargetVisibility(tx, where.clientId, targetId, visibility, ctx.user.id);
    return visibility === "client" ? "The client can see it now." : "It's internal now.";
  });
}

/** Deletes a target and its history. */
export async function removeTarget(_: GoalFormState, form: FormData): Promise<GoalFormState> {
  const parsed = z
    .object({ ...target, sure: z.literal("yes").optional() })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: UNCLEAR };
  const { targetId, sure, ...where } = parsed.data;
  if (sure !== "yes") return { error: "Tick the box to confirm the delete." };
  return changeGoals(where, async (tx) => {
    await deleteTarget(tx, where.clientId, targetId);
    return "Target deleted.";
  });
}
