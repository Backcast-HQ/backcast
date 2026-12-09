"use server";

import {
  createField,
  deleteField,
  FieldRuleError,
  getBrand,
  listBrandFields,
  setBrandFieldEnabled,
  updateField,
  type ScopedTx,
} from "@backcast/db";
import type { FieldOutput, FieldRule } from "@backcast/core";
import { revalidatePath } from "next/cache";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface FieldActionResult {
  error?: string;
}

/** What the editor sends: the whole field, as it stands. */
export interface FieldDraft {
  key: string;
  label: string;
  rules: FieldRule[];
  fallback: FieldOutput | null;
}

/**
 * Runs one change to a brand's fields. A server action can be called directly, so the role and
 * the brand are checked here, in the same transaction as the change. A rule the change breaks
 * (a missing, turned-off or self-reading field, a bad pattern) comes back as the form's error,
 * after the transaction has rolled back.
 */
async function changeFields(
  slug: string,
  brandId: string,
  change: (tx: ScopedTx, workspaceId: string) => Promise<string | null>,
): Promise<FieldActionResult> {
  const ctx = await requireWorkspace(slug);
  try {
    const error = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "Only the workspace's owners and admins can change fields.";
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      return change(tx, ctx.workspace.id);
    });
    if (error) return { error };
  } catch (error) {
    if (error instanceof FieldRuleError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return {};
}

const definition = (d: FieldDraft) => ({ label: d.label, rules: d.rules, fallback: d.fallback });

/**
 * Saves a field from the editor. A new key adds one; the brand's own field is updated; an
 * inherited workspace field becomes the brand's own, overriding the workspace's.
 */
export async function saveField(
  slug: string,
  brandId: string,
  draft: FieldDraft,
): Promise<FieldActionResult> {
  return changeFields(slug, brandId, async (tx, workspaceId) => {
    const existing = (await listBrandFields(tx, brandId)).find((f) => f.key === draft.key);
    if (existing?.source === "brand") {
      return (await updateField(tx, existing.id, definition(draft)))
        ? null
        : "That field is gone. Reload the page.";
    }
    await createField(tx, workspaceId, brandId, {
      key: draft.key,
      ...definition(draft),
      ...(existing ? { enabled: existing.enabled } : {}),
    });
    return null;
  });
}

/** Adds a field; refused when the brand already has one with that key. */
export async function addField(
  slug: string,
  brandId: string,
  draft: FieldDraft,
): Promise<FieldActionResult> {
  return changeFields(slug, brandId, async (tx, workspaceId) => {
    if ((await listBrandFields(tx, brandId)).some((f) => f.key === draft.key)) {
      return `There's already a field with the key ${draft.key}. Pick another.`;
    }
    await createField(tx, workspaceId, brandId, { key: draft.key, ...definition(draft) });
    return null;
  });
}

/** Turns a field on or off for the brand. */
export async function setFieldEnabled(
  slug: string,
  brandId: string,
  key: string,
  enabled: boolean,
): Promise<FieldActionResult> {
  return changeFields(slug, brandId, async (tx, workspaceId) =>
    (await setBrandFieldEnabled(tx, workspaceId, brandId, key, enabled))
      ? null
      : "That field is gone. Reload the page.",
  );
}

/**
 * Removes the brand's own field. For one that overrides a workspace field, this is the reset: the
 * workspace's applies again.
 */
export async function removeField(
  slug: string,
  brandId: string,
  key: string,
): Promise<FieldActionResult> {
  return changeFields(slug, brandId, async (tx) => {
    const own = (await listBrandFields(tx, brandId)).find(
      (f) => f.key === key && f.source === "brand",
    );
    if (!own) return "That field is gone. Reload the page.";
    await deleteField(tx, own.id);
    return null;
  });
}
