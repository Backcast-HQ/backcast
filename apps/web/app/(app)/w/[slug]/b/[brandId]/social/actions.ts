"use server";

// Setting a post's category by hand from the Posts tab (ADR 0052, section 5): an entry in the
// field's lookup on post.id, which the field reads before its rules. Owners and admins only, as
// for every lookup change, checked in the transaction that makes it; an operate-as session with
// `write` may set one.
import { getBrand, listBrandConnections, LookupError, setPostCategory } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";

const Input = z.object({
  brandId: z.guid(),
  connectionId: z.guid(),
  field: z.string().min(1).max(63),
  postId: z.string().min(1).max(200),
  category: z.string().trim().max(200).nullable(),
});

/** Sets one post's category in a field by hand, or clears it (an empty or null category). */
export const setCategory = workspaceAction(
  asError,
  async function setCategory(slug: string, input: unknown): Promise<ActionResult> {
    const parsed = Input.safeParse(input);
    if (!parsed.success) return { error: "That category can't be saved. Reload the page." };
    const { brandId, connectionId, field, postId } = parsed.data;
    const category = parsed.data.category === "" ? null : parsed.data.category;
    const ctx = await requireWorkspace(slug);
    try {
      const error = await inWorkspace(ctx, async (tx, role) => {
        if (!canAddBrands(role)) {
          return "Only the workspace's owners and admins can set a post's category.";
        }
        if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
        const connection = (await listBrandConnections(tx, brandId)).find(
          (c) => c.id === connectionId && c.inReports,
        );
        if (!connection) return "That account isn't in this brand's reports.";
        await setPostCategory(tx, {
          workspaceId: ctx.workspace.id,
          brandId,
          fieldKey: field,
          source: connection.provider,
          postId,
          category,
          by: ctx.user.id,
        });
        return null;
      });
      if (error) return { error };
    } catch (error) {
      if (error instanceof LookupError) return { error: error.message };
      throw error;
    }
    revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
    return {
      done:
        category === null
          ? "The post's category follows the rules again."
          : `The post's category set to ${quoted(category)}.`,
    };
  },
  { operateAs: "write" },
);
