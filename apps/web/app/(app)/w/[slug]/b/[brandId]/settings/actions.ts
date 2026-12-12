"use server";

import { asError, nothing, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { getBrand, removeBrandLogo, setBrandLogo, updateBrand } from "@backcast/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dashboardAfterTypeChange, resetDashboard } from "../../../../../../../lib/dashboard.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { parseLogoBackground, parseThemeChoice } from "../../../../../../../lib/brand-theme.ts";
import { checkLogo } from "../../../../../../../lib/logo-file.ts";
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
  { operateAs: "write" },
);

export interface BrandThemeState {
  error?: string;
  field?: string;
  saved?: boolean;
}

/**
 * Saves a brand's accent color (ADR 0029): a preset, a custom hex, or Contour's own (stored as
 * null). Owners and admins only, checked in the same transaction as the update.
 */
export const saveBrandTheme = workspaceAction(
  asError,
  async function saveBrandTheme(
    slug: string,
    brandId: string,
    _prev: BrandThemeState,
    form: FormData,
  ): Promise<BrandThemeState> {
    const ctx = await requireWorkspace(slug);
    const parsed = parseThemeChoice(text(form, "choice"), text(form, "custom"));
    if (!parsed.ok) return { error: parsed.error, field: parsed.field };
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return (await updateBrand(tx, brandId, { accentColor: parsed.accentColor }))
        ? ("saved" as const)
        : ("missing" as const);
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand." };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived." };
    // The whole workspace's layout: every page of the brand wears the theme.
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    return { saved: true };
  },
);

export interface BrandLogoState {
  error?: string;
  field?: "file" | "background";
  saved?: "saved" | "removed";
}

/**
 * Sets a brand's logo and the color behind it (ADR 0029). The file is optional when only the
 * background changes; it's checked by its bytes, never its name or type. Owners and admins only,
 * checked in the same transaction as the write.
 */
export const saveBrandLogo = workspaceAction(
  asError,
  async function saveBrandLogo(
    slug: string,
    brandId: string,
    _prev: BrandLogoState,
    form: FormData,
  ): Promise<BrandLogoState> {
    const ctx = await requireWorkspace(slug);
    const background = parseLogoBackground(text(form, "background"));
    if (!background.ok) return { error: background.error, field: "background" };
    const file = form.get("file");
    let logo = null;
    if (file instanceof Blob && file.size > 0) {
      const checked = checkLogo(Buffer.from(await file.arrayBuffer()));
      if (!checked.ok) return { error: checked.error, field: "file" };
      logo = checked.logo;
    }
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      const brand = await getBrand(tx, brandId);
      if (!brand) return "missing" as const;
      // Without a file there must be a logo already, or nothing is saved, the background included.
      if (!logo && !brand.logo) return "no-file" as const;
      await updateBrand(tx, brandId, { logoBackground: background.logoBackground });
      if (logo) await setBrandLogo(tx, ctx.workspace.id, brandId, logo);
      return "saved" as const;
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand." };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived." };
    if (outcome === "no-file") return { error: "Choose an image file.", field: "file" };
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    return { saved: "saved" };
  },
);

/** Removes a brand's logo; its letter tile shows again. Owners and admins only. */
export const removeLogo = workspaceAction(
  asError,
  async function removeLogo(slug: string, brandId: string): Promise<BrandLogoState> {
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      if (!(await getBrand(tx, brandId))) return "missing" as const;
      await removeBrandLogo(tx, brandId);
      return "removed" as const;
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand." };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived." };
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    return { saved: "removed" };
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
    const dashboard = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "none";
      const brand = await getBrand(tx, brandId);
      const next = brand ? withPart(brand.businessType, part, on) : null;
      if (!brand || !next || next === brand.businessType) return "none";
      await updateBrand(tx, brandId, { businessType: next });
      // A Dashboard nobody edited follows the new type; an edited one is the person's to choose.
      return dashboardAfterTypeChange(tx, {
        brandId,
        from: brand.businessType,
        userId: ctx.user.id,
      });
    });
    // The whole workspace's layout: the menu's switcher and brand section show the name too.
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    // Says what happened to the Dashboard, or asks about an edited one.
    if (dashboard !== "none") {
      redirect(workspacePath(ctx.workspace.slug, `/b/${brandId}/settings?dashboard=${dashboard}`));
    }
  },
  { operateAs: "write" },
);

/**
 * The person's answer after a type change, for a Dashboard they'd edited: reset it to the starter
 * for the brand's type now and publish it (what it replaces stays in History). Keeping it needs no
 * action. Owners and admins only, as the type change is.
 */
export const resetDashboardToType = workspaceAction(
  nothing,
  async function resetDashboardToType(
    slug: string,
    brandId: string,
    shownAt: string,
  ): Promise<void> {
    const loadedAt = new Date(shownAt);
    if (Number.isNaN(loadedAt.getTime())) return;
    const ctx = await requireWorkspace(slug);
    const reset = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return false;
      // Refused if the Dashboard was saved after the choice was shown: the person asks again.
      return resetDashboard(tx, { brandId, userId: ctx.user.id, loadedAt });
    });
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    redirect(
      workspacePath(
        ctx.workspace.slug,
        `/b/${brandId}/settings?dashboard=${reset ? "reset" : "changed"}`,
      ),
    );
  },
  { operateAs: "write" },
);
