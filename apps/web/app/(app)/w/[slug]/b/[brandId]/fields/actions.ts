"use server";

import {
  createField,
  deleteField,
  FieldRuleError,
  getBrand,
  listBrandFields,
  setBrandFieldEnabled,
  setLeadEvents,
  updateField,
  type ScopedTx,
} from "@backcast/db";
import { FieldDefinition, FieldKey, type FieldOutput, type FieldRule } from "@backcast/core";
import { revalidatePath } from "next/cache";
import { parseLeadEvents, type LeadEventsState } from "../../../../../../../lib/lead-events.ts";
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
  if (!UUID.test(brandId)) return { error: "This brand is gone or archived." };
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BAD_DRAFT = "That field can't be saved as it is. Reload the page and try again.";

/**
 * The draft as the core schemas read it, or null. A server action takes whatever a caller sends,
 * so the draft is checked here, before anything reaches the database (which checks it again).
 */
function parseDraft(draft: unknown): { key: string; definition: FieldDefinition } | null {
  if (typeof draft !== "object" || draft === null) return null;
  const { key, ...rest } = draft as Record<string, unknown>;
  const k = FieldKey.safeParse(key);
  const d = FieldDefinition.safeParse(rest);
  return k.success && d.success ? { key: k.data, definition: d.data } : null;
}

/**
 * Saves a field from the editor. A new key adds one; the brand's own field is updated; an
 * inherited workspace field becomes the brand's own, overriding the workspace's.
 */
export async function saveField(
  slug: string,
  brandId: string,
  draft: FieldDraft,
): Promise<FieldActionResult> {
  const parsed = parseDraft(draft);
  if (!parsed) return { error: BAD_DRAFT };
  const { key, definition } = parsed;
  return changeFields(slug, brandId, async (tx, workspaceId) => {
    const existing = (await listBrandFields(tx, brandId)).find((f) => f.key === key);
    if (existing?.source === "brand") {
      return (await updateField(tx, existing.id, definition))
        ? null
        : "That field is gone. Reload the page.";
    }
    await createField(tx, workspaceId, brandId, {
      key,
      ...definition,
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
  const parsed = parseDraft(draft);
  if (!parsed) return { error: BAD_DRAFT };
  const { key, definition } = parsed;
  return changeFields(slug, brandId, async (tx, workspaceId) => {
    if ((await listBrandFields(tx, brandId)).some((f) => f.key === key)) {
      return `There's already a field with the key ${key}. Pick another.`;
    }
    await createField(tx, workspaceId, brandId, { key, ...definition });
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
  if (typeof enabled !== "boolean" || typeof key !== "string") return { error: BAD_DRAFT };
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
  if (typeof key !== "string") return { error: BAD_DRAFT };
  return changeFields(slug, brandId, async (tx) => {
    const own = (await listBrandFields(tx, brandId)).find(
      (f) => f.key === key && f.source === "brand",
    );
    if (!own) return "That field is gone. Reload the page.";
    await deleteField(tx, own.id);
    return null;
  });
}

/**
 * Saves which GA4 key events count as the brand's leads. Owners and admins only, checked in the
 * same transaction as the update. An empty choice is allowed: leads then has no source.
 */
export async function saveLeadEvents(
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
}
