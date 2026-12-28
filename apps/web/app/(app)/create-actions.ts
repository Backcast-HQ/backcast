"use server";

import { asError, workspaceAction } from "../../lib/workspace-action.ts";
import { createBrand, createWorkspace, postgresError, SlugTakenError } from "@backcast/db";
import type { BrandAllowance, HostLink } from "@backcast/plugin-api";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../../lib/db.ts";
import { refusedInOperateAs } from "../../lib/operate-as.ts";
import { requireUser } from "../../lib/session.ts";
import { canAddBrands, parseNewBrand, parseNewWorkspace } from "../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../lib/workspace.ts";
import { HELD_REFUSAL } from "../../lib/workspace-session.ts";
import { brandAllowed, workspaceSlugAllowed } from "../../lib/plugins.ts";
import { workspacePath, workspaceUrl } from "../../lib/workspace-hosts.ts";

type Refusal = Extract<BrandAllowance, { ok: false }>;

export interface CreateFormState {
  error?: string;
  /** With an error from the host: a way on, shown as a link under it (already checked as safe). */
  action?: HostLink;
  /** The field the error is about, if one is. */
  field?: string;
  /** Echoed back so a failed attempt doesn't clear what was typed. */
  values?: Record<string, string>;
}

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Creates a workspace with the signed-in person as its owner, and opens it. */
export async function createWorkspaceAction(
  _prev: CreateFormState,
  form: FormData,
): Promise<CreateFormState> {
  const user = await requireUser("/workspaces/new");
  const values = { name: text(form, "name"), slug: text(form, "slug") };
  // Nor does a sign-in held to one workspace (ADR 0063).
  if (user.onlyWorkspace) return { error: HELD_REFUSAL, values };
  // A session as a member (ADR 0030) never makes a workspace in their name.
  const operating = await refusedInOperateAs();
  if (operating) return { error: operating, values };
  const parsed = parseNewWorkspace(values);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field, values };
  const allowed = await workspaceSlugAllowed(parsed.data.slug);
  if (!allowed.ok) return { error: allowed.reason, field: "slug", values };
  try {
    await createWorkspace(getDb().tenant, user.id, parsed.data);
  } catch (error) {
    if (!(error instanceof SlugTakenError)) throw error;
    return { error: "That address is taken. Try another.", field: "slug", values };
  }
  // Made on the shared host: with workspace subdomains, off to the new workspace's own.
  redirect(workspaceUrl(parsed.data.slug));
}

/**
 * Adds a brand to the workspace at `slug` and opens its Overview. Only owners and admins may:
 * the role is checked inside the same transaction as the insert.
 */
export const addBrandAction = workspaceAction(
  asError,
  async function addBrandAction(
    slug: string,
    _prev: CreateFormState,
    form: FormData,
  ): Promise<CreateFormState> {
    const ctx = await requireWorkspace(slug);
    const values = {
      name: text(form, "name"),
      timeZone: text(form, "timeZone"),
      currency: text(form, "currency"),
      businessType: text(form, "businessType"),
    };
    const parsed = parseNewBrand(values);
    if (!parsed.ok) return { error: parsed.error, field: parsed.field, values };
    let outcome: { id: string } | { refused: Refusal } | null;
    try {
      outcome = await inWorkspace(ctx, async (tx, role) => {
        if (!canAddBrands(role)) return null;
        // A host may limit brands: asked under a lock on the workspace, in this transaction.
        const allowed = await brandAllowed(tx, ctx.workspace);
        if (!allowed.ok) return { refused: allowed };
        return { id: (await createBrand(tx, ctx.workspace.id, parsed.data)).id };
      });
    } catch (error) {
      // The database knows fewer zones than the browser's list, or a different spelling.
      const pg = postgresError(error);
      if (pg?.code !== "23514") throw error;
      const field = pg.message.includes("time_zone") ? "timeZone" : "currency";
      return { error: "Choose another from the list.", field, values };
    }
    if (!outcome) {
      return { error: "Only the workspace's owners and admins can add brands.", values };
    }
    if ("refused" in outcome) {
      const { reason, action } = outcome.refused;
      return action ? { error: reason, action, values } : { error: reason, values };
    }
    // The menu's brand switcher (the workspace's layout) lists the new brand.
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    redirect(workspacePath(ctx.workspace.slug, `/b/${outcome.id}`));
  },
);
