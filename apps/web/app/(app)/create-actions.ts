"use server";

import { createBrand, createWorkspace, postgresError, SlugTakenError } from "@backcast/db";
import { redirect } from "next/navigation";
import { getDb } from "../../lib/db.ts";
import { requireUser } from "../../lib/session.ts";
import { canAddBrands, parseNewBrand, parseNewWorkspace } from "../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../lib/workspace.ts";
import { workspaceSlugAllowed } from "../../lib/plugins.ts";
import { workspacePath, workspaceUrl } from "../../lib/workspace-hosts.ts";

export interface CreateFormState {
  error?: string;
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
export async function addBrandAction(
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
  let brandId: string | null;
  try {
    brandId = await inWorkspace(ctx, async (tx, role) =>
      canAddBrands(role) ? (await createBrand(tx, ctx.workspace.id, parsed.data)).id : null,
    );
  } catch (error) {
    // The database knows fewer zones than the browser's list, or a different spelling.
    const pg = postgresError(error);
    if (pg?.code !== "23514") throw error;
    const field = pg.message.includes("time_zone") ? "timeZone" : "currency";
    return { error: "Choose another from the list.", field, values };
  }
  if (!brandId) {
    return { error: "Only the workspace's owners and admins can add brands.", values };
  }
  redirect(workspacePath(ctx.workspace.slug, `/b/${brandId}`));
}
