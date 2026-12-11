"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { setLeadActions, setPurchaseActions } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { nextPurchaseActions } from "../../../../../../../lib/conversions.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface PurchaseActionsState {
  error?: string;
  saved?: "chosen" | "cleared";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const values = (form: FormData, key: string) =>
  form.getAll(key).filter((v): v is string => typeof v === "string");

/**
 * Saves which conversion actions count as the brand's purchases (ADR 0016): what's ticked on the
 * page, keeping saved actions the page didn't show. **Clear** goes back to none. Owners and admins
 * only, checked in the same transaction as the change.
 */
export const savePurchaseActions = workspaceAction(
  asError,
  async function savePurchaseActions(
    slug: string,
    brandId: string,
    _prev: PurchaseActionsState,
    form: FormData,
  ): Promise<PurchaseActionsState> {
    if (!UUID.test(brandId)) return { error: "This brand is gone or archived." };
    const ctx = await requireWorkspace(slug);
    const clear = form.get("intent") === "clear";
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return setPurchaseActions(tx, brandId, (saved) =>
        clear ? [] : nextPurchaseActions(values(form, "action"), values(form, "shown"), saved),
      );
    });
    switch (outcome) {
      case "forbidden":
        return { error: "Only the workspace's owners and admins can change a brand." };
      case "missing":
        return { error: "This brand is gone or archived." };
      case "invalid":
        return {
          error:
            "One of those actions isn't on this brand's ad accounts any more. Reload the page.",
        };
      case "too_many":
        return { error: "Choose up to 200 actions." };
      case "saved":
        revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
        return { saved: clear ? "cleared" : "chosen" };
    }
  },
  { operateAs: "write" },
);

/**
 * Saves which Google Ads conversion actions count as the brand's ad leads (ADR 0032), as purchase
 * actions are saved: what's ticked, keeping saved actions the page didn't show. **Clear** goes back
 * to none. Owners and admins only, checked in the same transaction as the change.
 */
export const saveLeadActions = workspaceAction(
  asError,
  async function saveLeadActions(
    slug: string,
    brandId: string,
    _prev: PurchaseActionsState,
    form: FormData,
  ): Promise<PurchaseActionsState> {
    if (!UUID.test(brandId)) return { error: "This brand is gone or archived." };
    const ctx = await requireWorkspace(slug);
    const clear = form.get("intent") === "clear";
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return setLeadActions(tx, brandId, (saved) =>
        clear ? [] : nextPurchaseActions(values(form, "lead"), values(form, "leadShown"), saved),
      );
    });
    switch (outcome) {
      case "forbidden":
        return { error: "Only the workspace's owners and admins can change a brand." };
      case "missing":
        return { error: "This brand is gone or archived." };
      case "invalid":
        return {
          error:
            "One of those actions isn't on this brand's Google Ads accounts any more. Reload the page.",
        };
      case "too_many":
        return { error: "Choose up to 200 actions." };
      case "saved":
        revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
        return { saved: clear ? "cleared" : "chosen" };
    }
  },
);
