"use server";

import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { setConnectionAlerts } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../lib/action-result.ts";

const AlertsForm = z.object({ slug: z.string().min(1), value: z.enum(["on", "off"]) });

/**
 * Turns the signed-in person's own connection alert emails on or off in this workspace. Only their
 * own membership changes, whoever calls it.
 */
export const setAlerts = workspaceAction(
  asError,
  async function setAlerts(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = AlertsForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, value } = parsed.data;
    const ctx = await requireWorkspace(slug);
    await inWorkspace(ctx, (tx) => setConnectionAlerts(tx, ctx.user.id, value === "on"));
    revalidatePath(`/w/${slug}/settings/notifications`);
    return { done: `Emails about connections turned ${value}.` };
  },
);
