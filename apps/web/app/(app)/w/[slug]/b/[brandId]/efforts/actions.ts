"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  assignEfforts,
  GoalRuleError,
  listEngagements,
  renameEffort,
  setEffortDates,
  setEffortStatus,
} from "@backcast/goals";
import { z } from "zod";
import { changeGoals, type GoalFormState } from "../../../../../../../lib/goal-change.ts";
import { quoted } from "../../../../../../../lib/action-result.ts";

const optionalDay = z.union([z.literal(""), z.iso.date()]).transform((d) => (d === "" ? null : d));
const target = { slug: z.string().min(1), brandId: z.uuid() };

const bulkForm = z.object({
  ...target,
  intent: z.enum(["assign", "archive", "restore"]),
  effortIds: z.array(z.uuid()).max(2000),
  engagement: z.union([z.literal(""), z.literal("none"), z.uuid()]).optional(),
});

const plural = (n: number) => (n === 1 ? "1 effort" : `${n} efforts`);

/** Assigns, archives or restores the efforts ticked in the list. */
export const changeEfforts = workspaceAction(
  asError,
  async function changeEfforts(prev: GoalFormState, form: FormData): Promise<GoalFormState> {
    const result = await changeTicked(prev, form);
    if (!result.error) return result;
    // React resets the form after an action, and that clears the tick boxes joined to it. A refused
    // change sends back what was ticked and picked, so the bar can put them back.
    return {
      ...result,
      values: {
        ticked: form.getAll("effortId").map(String).join(","),
        engagement: String(form.get("engagement") ?? ""),
      },
    };
  },
  { operateAs: "write" },
);

async function changeTicked(_: GoalFormState, form: FormData): Promise<GoalFormState> {
  const parsed = bulkForm.safeParse({
    ...Object.fromEntries(form),
    effortIds: form.getAll("effortId"),
  });
  if (!parsed.success) return { error: "That request wasn't understood. Reload the page." };
  const { intent, effortIds, engagement, ...where } = parsed.data;
  if (effortIds.length === 0) return { error: "Tick at least one effort first." };
  if (intent === "assign" && !engagement) {
    return { error: "Pick an engagement to assign them to." };
  }
  return changeGoals(where, async (tx) => {
    const n = plural(effortIds.length);
    if (intent !== "assign") {
      const status = intent === "archive" ? "archived" : "active";
      await setEffortStatus(tx, where.brandId, effortIds, status);
      return intent === "archive" ? `Archived ${n}.` : `Restored ${n}.`;
    }
    const to = engagement === "none" || engagement === undefined ? null : engagement;
    if (to === null) {
      await assignEfforts(tx, where.brandId, effortIds, null);
      return `Took ${n} out of their engagement.`;
    }
    // Only an active engagement takes efforts; the list offers no others.
    const into = (await listEngagements(tx, where.brandId, { status: "active" })).find(
      (e) => e.id === to,
    );
    if (!into) throw new GoalRuleError("that engagement is archived or gone");
    await assignEfforts(tx, where.brandId, effortIds, to);
    return `Assigned ${n} to ${quoted(into.name)}.`;
  });
}

const editForm = z.object({
  ...target,
  effortId: z.uuid(),
  name: z.string().max(500),
  startsOn: optionalDay,
  endsOn: optionalDay,
  // What the form showed, so a change to the dates alone doesn't mark the name as a person's.
  nameWas: z.string().max(500),
  startsWas: optionalDay,
  endsWas: optionalDay,
});

/** Renames an effort and sets its dates. Discovery leaves whatever a person changed alone. */
export const editEffort = workspaceAction(
  asError,
  async function editEffort(_: GoalFormState, form: FormData): Promise<GoalFormState> {
    // A refused change gives back what was typed, so the form shows it again instead of resetting.
    const typed = {
      name: String(form.get("name") ?? ""),
      startsOn: String(form.get("startsOn") ?? ""),
      endsOn: String(form.get("endsOn") ?? ""),
    };
    const parsed = editForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      const error =
        field === "name"
          ? "Keep the name to 500 characters."
          : field === "startsOn" || field === "endsOn"
            ? "Enter the dates as days, or leave them empty."
            : "That request wasn't understood. Reload the page.";
      return { error, values: typed };
    }
    const { effortId, name, startsOn, endsOn, nameWas, startsWas, endsWas, ...where } = parsed.data;
    const result = await changeGoals(where, async (tx) => {
      // Spaces alone aren't a rename: renameEffort trims, and would still mark the name as a person's.
      if (name.trim() !== nameWas.trim()) await renameEffort(tx, where.brandId, effortId, name);
      if (startsOn !== startsWas || endsOn !== endsWas) {
        await setEffortDates(tx, where.brandId, effortId, startsOn, endsOn);
      }
      return `Effort ${quoted(name)} saved.`;
    });
    return result.error ? { ...result, values: typed } : result;
  },
  { operateAs: "write" },
);
