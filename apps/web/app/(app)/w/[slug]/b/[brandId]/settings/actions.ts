"use server";

import { getBrand, setLeadEvents, updateBrand } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { isBrandPart, withPart } from "../../../../../../../lib/business-types.ts";
import { parseLeadEvents } from "../../../../../../../lib/lead-events.ts";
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
export async function saveBrandSettings(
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
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return { saved: true, values };
}

/**
 * Saves which GA4 key events count as the brand's leads. Owners and admins only, checked in the
 * same transaction as the update. An empty choice is allowed: leads then has no source.
 */
export async function saveLeadEvents(
  slug: string,
  brandId: string,
  _prev: BrandSettingsState,
  form: FormData,
): Promise<BrandSettingsState> {
  const ctx = await requireWorkspace(slug);
  const ticked = form.getAll("event").filter((v): v is string => typeof v === "string");
  const typed = text(form, "otherEvents");
  // Echoed back on any error, so a failed save doesn't undo what was ticked and typed.
  const values = { event: ticked.join(","), otherEvents: typed };
  const parsed = parseLeadEvents(ticked, typed);
  if (!parsed.ok) return { error: parsed.error, field: "otherEvents", values };
  const outcome = await inWorkspace(ctx, async (tx, role) => {
    if (!canAddBrands(role)) return "forbidden" as const;
    return (await setLeadEvents(tx, brandId, parsed.events))
      ? ("saved" as const)
      : ("missing" as const);
  });
  if (outcome === "forbidden") {
    return { error: "Only the workspace's owners and admins can change a brand.", values };
  }
  if (outcome === "missing") return { error: "This brand is gone or archived.", values };
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return { saved: true };
}

/**
 * Adds or removes a brand's sales or its leads: the button on each section. A brand keeps at least
 * one. Removing leads keeps the chosen key events, so adding leads back restores them. Owners and
 * admins only, checked in the same transaction as the update.
 */
export async function changeBrandPart(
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
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
}
