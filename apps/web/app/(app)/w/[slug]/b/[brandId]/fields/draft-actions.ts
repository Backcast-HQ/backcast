"use server";

// Discarding an AI draft (ADR 0037), from its card in the assistant, its banner on the Fields
// page or its panel on an engagement's targets. Only the person it was drafted for can, while it's open; it's kept, discarded, until the
// daily sweep deletes it. An operate-as session never discards (ADR 0030): it isn't marked.
import { asPerson, discardAiDraft, getBrand } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../../lib/action-result.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Discards the person's open draft on the brand. */
export const discardDraftAction = workspaceAction(
  asError,
  async function discardDraftAction(
    slug: string,
    brandId: string,
    draftId: string,
  ): Promise<ActionResult> {
    if (typeof brandId !== "string" || !UUID.test(brandId)) {
      return { error: "This brand is gone or archived." };
    }
    if (typeof draftId !== "string" || !UUID.test(draftId)) {
      return { error: "That draft is gone." };
    }
    const ctx = await requireWorkspace(slug);
    const error = await inWorkspace(ctx, async (tx) => {
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      const done = await asPerson(tx, ctx.user.id, (p) => discardAiDraft(p, draftId, ctx.user.id));
      return done ? null : "That draft is gone: it was accepted, discarded or expired.";
    });
    if (error) return { error };
    revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
    return { done: "Draft discarded." };
  },
);
