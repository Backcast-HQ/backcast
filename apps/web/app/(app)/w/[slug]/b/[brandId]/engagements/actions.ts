"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { createEngagement, updateEngagement, listEngagements } from "@backcast/goals";
import { redirect } from "next/navigation";
import { z } from "zod";
import { changeGoals, type GoalFormState } from "../../../../../../../lib/goal-change.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { quoted } from "../../../../../../../lib/action-result.ts";

const optionalDay = z.union([z.literal(""), z.iso.date()]).transform((d) => (d === "" ? null : d));
const target = { slug: z.string().min(1), brandId: z.uuid() };
const fields = { name: z.string().max(200), startsOn: optionalDay, endsOn: optionalDay };

/** What was typed, so a refused form shows it again instead of resetting. */
const typed = (form: FormData) => ({
  name: String(form.get("name") ?? ""),
  startsOn: String(form.get("startsOn") ?? ""),
  endsOn: String(form.get("endsOn") ?? ""),
});
/** The first problem with a sent form, in words. */
function problem(error: z.ZodError): string {
  const field = error.issues[0]?.path[0];
  if (field === "name") return "Keep the name to 200 characters.";
  if (field === "startsOn" || field === "endsOn") {
    return "Enter the dates as days, or leave them empty.";
  }
  return "That request wasn't understood. Reload the page.";
}

/** Makes an engagement and opens it. */
export const addEngagement = workspaceAction(
  asError,
  async function addEngagement(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const parsed = z.object({ ...target, ...fields }).safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: problem(parsed.error), values: typed(form) };
    const { slug, brandId, name, startsOn, endsOn } = parsed.data;
    const result = await changeGoals({ slug, brandId }, (tx, ctx) =>
      createEngagement(tx, { workspaceId: ctx.workspace.id, brandId, name, startsOn, endsOn }),
    );
    if (result.error) return { ...result, values: typed(form) };
    redirect(workspacePath(slug, `/b/${brandId}/engagements/${result.done}`));
  },
  { operateAs: "write" },
);

/** Renames an engagement and sets its dates. */
export const editEngagement = workspaceAction(
  asError,
  async function editEngagement(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const parsed = z
      .object({ ...target, ...fields, engagementId: z.uuid() })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: problem(parsed.error), values: typed(form) };
    const { slug, brandId, engagementId, name, startsOn, endsOn } = parsed.data;
    const result = await changeGoals({ slug, brandId }, async (tx) => {
      await updateEngagement(tx, brandId, engagementId, { name, startsOn, endsOn });
      return `Engagement ${quoted(name)} saved.`;
    });
    return result.error ? { ...result, values: typed(form) } : result;
  },
  { operateAs: "write" },
);

/** Archives an engagement, or restores it. Its efforts stay in it either way. */
export const setEngagementStatus = workspaceAction(
  asError,
  async function setEngagementStatus(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    const parsed = z
      .object({ ...target, engagementId: z.uuid(), status: z.enum(["active", "archived"]) })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That request wasn't understood. Reload the page." };
    const { slug, brandId, engagementId, status } = parsed.data;
    return changeGoals({ slug, brandId }, async (tx) => {
      await updateEngagement(tx, brandId, engagementId, { status });
      const name = (await listEngagements(tx, brandId)).find((e) => e.id === engagementId)?.name;
      return `Engagement ${quoted(name ?? "")} ${status === "archived" ? "archived" : "restored"}.`;
    });
  },
  { operateAs: "write" },
);
