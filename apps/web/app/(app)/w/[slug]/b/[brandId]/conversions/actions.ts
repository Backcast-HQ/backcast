"use server";

import { getPurchaseActions, setPurchaseActions } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { nextPurchaseActions } from "../../../../../../../lib/conversions.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface PurchaseActionsState {
  error?: string;
  saved?: "chosen" | "cleared";
}

const values = (form: FormData, key: string) =>
  form.getAll(key).filter((v): v is string => typeof v === "string");

/**
 * Saves which conversion actions count as the brand's purchases (ADR 0014): what's ticked on the
 * page, keeping saved actions the page didn't show. **Clear** goes back to none. Owners and admins
 * only, checked in the same transaction as the change.
 */
export async function savePurchaseActions(
  slug: string,
  brandId: string,
  _prev: PurchaseActionsState,
  form: FormData,
): Promise<PurchaseActionsState> {
  const ctx = await requireWorkspace(slug);
  const clear = form.get("intent") === "clear";
  const outcome = await inWorkspace(ctx, async (tx, role) => {
    if (!canAddBrands(role)) return "forbidden" as const;
    const next = clear
      ? []
      : nextPurchaseActions(
          values(form, "action"),
          values(form, "shown"),
          await getPurchaseActions(tx, brandId),
        );
    if (next === null) return "invalid" as const;
    return setPurchaseActions(tx, brandId, next);
  });
  switch (outcome) {
    case "forbidden":
      return { error: "Only the workspace's owners and admins can change a brand." };
    case "missing":
      return { error: "This brand is gone or archived." };
    case "invalid":
      return {
        error: "One of those actions isn't on this brand's ad accounts any more. Reload the page.",
      };
    case "too_many":
      return { error: "Choose up to 200 actions." };
    case "saved":
      revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
      return { saved: clear ? "cleared" : "chosen" };
  }
}
