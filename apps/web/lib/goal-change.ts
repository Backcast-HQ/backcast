import "server-only";
import { getBrand, type ScopedTx } from "@backcast/db";
import { GoalNotFoundError, GoalRuleError } from "@backcast/goals";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { canManageGoals, sentence } from "./goals.ts";
import { inWorkspace, requireWorkspace, type WorkspaceContext } from "./workspace.ts";
import type { ActionResult } from "./action-result.ts";

/** What a goals form shows after it's sent: an error, or a line saying what changed. */
export interface GoalFormState extends ActionResult {
  /** With an error: the fields as sent, so the form shows them again. */
  values?: Record<string, string>;
}

/**
 * Runs one change to a brand's goals, from a server action. A server action can be called
 * directly, so the role is checked here, in the same transaction as the change, on every call. The
 * brand must be the workspace's. A rule the change breaks comes back as the form's error, after
 * the transaction has rolled back, so a refused change leaves nothing behind.
 */
export async function changeGoals(
  target: { slug: string; brandId: string },
  change: (tx: ScopedTx, ctx: WorkspaceContext) => Promise<string>,
): Promise<GoalFormState> {
  const ctx = await requireWorkspace(target.slug);
  let done: string;
  try {
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageGoals(role)) return { forbidden: true } as const;
      if (!(await getBrand(tx, target.brandId))) return { missing: true } as const;
      return { done: await change(tx, ctx) };
    });
    if ("forbidden" in outcome) return { error: "Only owners and admins can change goals." };
    if ("missing" in outcome) notFound();
    done = outcome.done;
  } catch (error) {
    if (error instanceof GoalRuleError) return { error: sentence(error.message) };
    if (error instanceof GoalNotFoundError) {
      return { error: "Something you picked no longer exists. Reload the page and try again." };
    }
    throw error;
  }
  revalidatePath(`/w/${target.slug}/b/${target.brandId}`, "layout");
  return { done };
}
