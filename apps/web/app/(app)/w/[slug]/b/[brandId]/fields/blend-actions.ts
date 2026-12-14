"use server";

// Changes to a brand's blends (ADR 0042, Decision 4), behind BACKCAST_SOURCED_METRICS. Owners and
// admins only, as with fields, checked in the transaction that makes the change. Nothing here
// deletes a blend: archiving hides it from pickers and keeps whatever reads it working.
import { sourcedMetricsEnabled } from "@backcast/core";
import { BlendError, getBlend, getBrand, setBlendArchived, type ScopedTx } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface BlendActionResult {
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE = "That blend is gone. Reload the page.";

/**
 * Runs one change to a brand's blends. A server action can be called directly, so the flag, the
 * role and the brand are checked here, in the same transaction as the change. A `BlendError` (a
 * part the catalog refuses, a key that's taken) comes back as the form's error, after the
 * transaction has rolled back.
 */
async function changeBlends(
  slug: string,
  brandId: string,
  change: (tx: ScopedTx, who: { workspaceId: string; userId: string }) => Promise<string | null>,
): Promise<BlendActionResult> {
  if (!sourcedMetricsEnabled()) return { error: "Blends aren't turned on for this install." };
  const ctx = await requireWorkspace(slug);
  if (typeof brandId !== "string" || !UUID.test(brandId)) {
    return { error: "This brand is gone or archived." };
  }
  try {
    const error = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "Only the workspace's owners and admins can change blends.";
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      return change(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id });
    });
    if (error) return { error };
  } catch (error) {
    if (error instanceof BlendError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return {};
}

/** The brand's own blend of that id, or null: never another brand's, nor a template. */
async function ownBlend(tx: ScopedTx, brandId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const blend = await getBlend(tx, id);
  return blend?.brandId === brandId ? blend : null;
}

const BAD_DRAFT = "That change can't be made as it is. Reload the page and try again.";

/** Archives the brand's blend, or brings it back. Whatever reads it keeps working. */
export const archiveBlend = workspaceAction(
  asError,
  async function archiveBlend(
    slug: string,
    brandId: string,
    blendId: string,
    archived: boolean,
  ): Promise<BlendActionResult> {
    if (typeof archived !== "boolean") return { error: BAD_DRAFT };
    return changeBlends(slug, brandId, async (tx, who) => {
      if (!(await ownBlend(tx, brandId, blendId))) return GONE;
      return (await setBlendArchived(tx, blendId, who.userId, archived)) ? null : GONE;
    });
  },
);
