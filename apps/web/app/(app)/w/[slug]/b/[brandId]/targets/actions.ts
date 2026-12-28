"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { acceptAiDraft, asPerson, openAiDraft } from "@backcast/db";
import { deleteTarget, GoalRuleError, setTargetValue, setTargetVisibility } from "@backcast/goals";
import { z } from "zod";
import { changeGoals, type GoalFormState } from "../../../../../../../lib/goal-change.ts";
import { sameTargetDraft } from "../../../../../../../lib/target-drafts.ts";
import { saveNewTarget } from "../../../../../../../lib/target-save.ts";
import { firstProblem, newTargetForm, targetValueField } from "../../../../../../../lib/targets.ts";

const target = { slug: z.string().min(1), brandId: z.uuid(), targetId: z.uuid() };
const UNCLEAR = "That request wasn't understood. Reload the page.";

/**
 * Adds a target to an engagement or an effort. The metric must be in the catalog, or with sourced
 * metrics on (ADR 0042) a metric with its source or one of the brand's custom metrics.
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
      await saveNewTarget(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id }, f);
      return "Target added.";
    });
    return result.error ? { ...result, values } : result;
  },
  { operateAs: "write" },
);

const DRAFT_GONE =
  "That draft is gone: it was accepted, discarded or expired. Reload the page, or add the target with Add a target.";

/**
 * Accepts the person's AI draft of a target (ADR 0037): Add target's own save, on what they accept
 * after any changes, with every check again, and the draft marked accepted with the target it made,
 * all in one transaction. Only the person it was drafted for may accept it, while it's open. The
 * engagement is the stored draft's, never the browser's, and a shared target still needs the box
 * ticked (ADR 0011).
 */
export const acceptTargetDraft = workspaceAction(
  asError,
  async function acceptTargetDraft(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const values = Object.fromEntries(
      [...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    const draftId = z.uuid().safeParse(values.draftId);
    if (!draftId.success) return { error: DRAFT_GONE, values };
    const parsed = newTargetForm.safeParse(values);
    if (!parsed.success) return { error: firstProblem(parsed.error), values };
    const sent = parsed.data;
    const result = await changeGoals(sent, async (tx, ctx) => {
      const userId = ctx.user.id;
      const open = await asPerson(tx, userId, (p) =>
        openAiDraft(p, draftId.data, { userId, brandId: sent.brandId, kind: "target" }),
      );
      if (!open) throw new GoalRuleError(DRAFT_GONE);
      // The draft's engagement, whatever the form sent.
      const { effortId: _effort, ...rest } = sent;
      const f = { ...rest, engagementId: open.payload.engagement_id };
      const id = await saveNewTarget(tx, { workspaceId: ctx.workspace.id, userId }, f);
      const edited = !sameTargetDraft(open.payload, f);
      const accepted = await asPerson(tx, userId, (p) =>
        acceptAiDraft(p, draftId.data, { userId, resultId: id, edited }),
      );
      // Thrown, not returned: the target just made rolls back with it.
      if (!accepted) throw new GoalRuleError(DRAFT_GONE);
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
      return "Target value changed.";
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
      return visibility === "shared" ? "Target shared." : "Target made internal.";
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
