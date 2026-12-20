"use server";

import { asError, nothing, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  getBrand,
  setCallRailLeads,
  setLeadActions,
  setLeadEvents,
  setPurchaseActions,
  updateBrand,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dashboardAfterTypeChange, resetDashboard } from "../../../../../../../lib/dashboard.ts";
import { isBrandPart, withPart } from "../../../../../../../lib/business-types.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { nextPurchaseActions } from "../../../../../../../lib/conversions.ts";
import { parseLeadEvents, type LeadEventsState } from "../../../../../../../lib/lead-events.ts";
import {
  parseCallRailLeads,
  type CallRailLeadsState,
} from "../../../../../../../lib/callrail-leads.ts";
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

/**
 * Saves which GA4 key events count as the brand's leads. Owners and admins only, checked in the
 * same transaction as the update. An empty choice is allowed: leads then has no source.
 */
export const saveLeadEvents = workspaceAction(
  asError,
  async function saveLeadEvents(
    slug: string,
    brandId: string,
    _prev: LeadEventsState,
    form: FormData,
  ): Promise<LeadEventsState> {
    const ctx = await requireWorkspace(slug);
    if (!UUID.test(brandId)) return { error: "This brand is gone or archived." };
    const names = form.getAll("event").filter((v): v is string => typeof v === "string");
    const parsed = parseLeadEvents(names, "");
    if (!parsed.ok) return { error: parsed.error };
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return (await setLeadEvents(tx, brandId, parsed.events))
        ? ("saved" as const)
        : ("missing" as const);
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand." };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived." };
    revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
    return { done: "Leads saved. They now count these events." };
  },
  { operateAs: "write" },
);

/**
 * Saves which CallRail calls and form submissions count as the brand's leads, `leads@callrail`
 * (ADR 0049), never added to GA4's. Owners and admins only, checked in the same transaction as the
 * update. None of either is allowed: CallRail's leads then have no source.
 */
export const saveCallRailLeads = workspaceAction(
  asError,
  async function saveCallRailLeads(
    slug: string,
    brandId: string,
    _prev: CallRailLeadsState,
    form: FormData,
  ): Promise<CallRailLeadsState> {
    const ctx = await requireWorkspace(slug);
    if (!UUID.test(brandId)) return { error: "This brand is gone or archived." };
    const parsed = parseCallRailLeads(form.get("calls"), form.get("forms"));
    if (!parsed.ok) return { error: parsed.error };
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "forbidden" as const;
      return (await setCallRailLeads(tx, brandId, parsed.choice))
        ? ("saved" as const)
        : ("missing" as const);
    });
    if (outcome === "forbidden") {
      return { error: "Only the workspace's owners and admins can change a brand." };
    }
    if (outcome === "missing") return { error: "This brand is gone or archived." };
    revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
    return { done: "CallRail leads saved." };
  },
  { operateAs: "write" },
);

/**
 * Adds or removes a brand's sales or its leads: the button on each half of the Conversions page. A brand keeps at least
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
      redirect(
        workspacePath(ctx.workspace.slug, `/b/${brandId}/conversions?dashboard=${dashboard}`),
      );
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
        `/b/${brandId}/conversions?dashboard=${reset ? "reset" : "changed"}`,
      ),
    );
  },
  { operateAs: "write" },
);
