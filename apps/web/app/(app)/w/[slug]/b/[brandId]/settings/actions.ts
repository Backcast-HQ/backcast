"use server";

import { asError, nothing, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { getBrand, updateBrand } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { isBrandPart, withPart } from "../../../../../../../lib/business-types.ts";
import { canAddBrands, parseBrandSettings } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface BrandSettingsState {
  error?: string;
  field?: string;
  saved?: boolean;
  values?: Record<string, string>;
}

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/**
 * Saves a brand's name. Only owners and admins may: the role is checked in the same transaction as
 * the update.
 */
export const saveBrandSettings = workspaceAction(
  asError,
  async function saveBrandSettings(
    slug: string,
    brandId: string,
    _prev: BrandSettingsState,
    form: FormData,
  ): Promise<BrandSettingsState> {
    const ctx = await requireWorkspace(slug);
    const values = { name: text(form, "name") };
    const parsed = parseBrandSettings(values);
    if (!parsed.ok) return { error: parsed.error, field: parsed.field, values };
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return (await updateBrand(tx, brandId, parsed.data))
        ? ("saved" as const)
        : ("missing" as const);
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand.", values };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived.", values };
    // The whole workspace's layout: the menu's switcher and brand section show the name too.
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    return { saved: true, values };
  },
);

/**
 * Adds or removes a brand's sales or its leads: the button on each section. A brand keeps at least
 * one. Removing leads keeps the chosen key events, so adding leads back restores them. Owners and
 * admins only, checked in the same transaction as the update.
 */
export const changeBrandPart = workspaceAction(
  nothing,
  async function changeBrandPart(
    slug: string,
    brandId: string,
    part: string,
    on: boolean,
  ): Promise<void> {
    if (!isBrandPart(part)) return;
    const ctx = await requireWorkspace(slug);
    await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return;
      const brand = await getBrand(tx, brandId);
      const next = brand ? withPart(brand.businessType, part, on) : null;
      if (next && next !== brand?.businessType)
        await updateBrand(tx, brandId, { businessType: next });
    });
    // The whole workspace's layout: the menu's switcher and brand section show the name too.
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
  },
);
