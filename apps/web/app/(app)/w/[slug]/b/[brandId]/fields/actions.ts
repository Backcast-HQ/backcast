"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  copyBrandFields,
  createField,
  deleteField,
  FieldRuleError,
  getBrand,
  listBrandFields,
  makeFieldTemplate,
  setBrandFieldEnabled,
  setLeadEvents,
  updateField,
  type ScopedTx,
} from "@backcast/db";
import {
  FieldDefinition,
  FieldKey,
  isColumnDimension,
  lookupTablesEnabled,
  type FieldOutput,
  type FieldRule,
} from "@backcast/core";
import { appNow } from "../../../../../../../lib/clock.ts";
import { dimensionPreviews, previewDays } from "../../../../../../../lib/field-previews.ts";
import { readsBeyondCampaigns, type DimensionPreview } from "../../../../../../../lib/fields.ts";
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
  if (!k.success || !d.success) return null;
  // Reading a dimension, or answering a field as it is, waits for lookup tables (ADR 0043).
  if (!lookupTablesEnabled() && readsBeyondCampaigns(d.data)) return null;
  return { key: k.data, definition: d.data };
}

/**
 * Saves a field from the editor. A new key adds one; the brand's own field is updated; an
 * inherited workspace field becomes the brand's own, overriding the workspace's.
 */
export const saveField = workspaceAction(
  asError,
  async function saveField(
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
  },
  { operateAs: "write" },
);

/** Adds a field; refused when the brand already has one with that key. */
export const addField = workspaceAction(
  asError,
  async function addField(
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
  },
  { operateAs: "write" },
);

/** Turns a field on or off for the brand. */
export const setFieldEnabled = workspaceAction(
  asError,
  async function setFieldEnabled(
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
  },
  { operateAs: "write" },
);

/**
 * Removes the brand's own field. For one that overrides a workspace field, this is the reset: the
 * workspace's applies again.
 */
export const removeField = workspaceAction(
  asError,
  async function removeField(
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
  },
);

/**
 * Makes the brand's own field the workspace's: every brand without its own gets these rules, and
 * this brand inherits them like the rest.
 */
export const shareField = workspaceAction(
  asError,
  async function shareField(
    slug: string,
    brandId: string,
    key: string,
  ): Promise<FieldActionResult> {
    if (typeof key !== "string") return { error: BAD_DRAFT };
    return changeFields(slug, brandId, async (tx, workspaceId) => {
      const own = (await listBrandFields(tx, brandId)).find(
        (f) => f.key === key && f.source === "brand",
      );
      if (!own) return "That field is gone. Reload the page.";
      await makeFieldTemplate(tx, workspaceId, own.id);
      return null;
    });
  },
);

export interface CopyFieldsResult extends FieldActionResult {
  copied?: number;
  skipped?: number;
}

/**
 * Copies another brand's own fields to this one. A key this brand already has is kept unless
 * `replace` is set. The source brand is read through the same workspace scope, so it can only be
 * one of this workspace's.
 */
export const copyFields = workspaceAction(
  asError,
  async function copyFields(
    slug: string,
    brandId: string,
    fromBrandId: string,
    replace: boolean,
  ): Promise<CopyFieldsResult> {
    if (
      typeof fromBrandId !== "string" ||
      !UUID.test(fromBrandId) ||
      typeof replace !== "boolean"
    ) {
      return { error: "Pick a brand to copy from." };
    }
    let counts = { copied: 0, skipped: 0 };
    const result = await changeFields(slug, brandId, async (tx, workspaceId) => {
      if (!(await getBrand(tx, fromBrandId))) return "That brand is gone or archived.";
      const done = await copyBrandFields(tx, workspaceId, fromBrandId, brandId, { replace });
      counts = { copied: done.copied.length, skipped: done.skipped.length };
      return null;
    });
    return result.error ? result : counts;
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
 * Each source's values of a dimension over the preview's days (ADR 0043), for the editor when a
 * rule picks a dimension the page didn't load. Reads only, through the semantic layer.
 */
export const previewDimension = workspaceAction(
  // A refused call (an operate-as session without read, say) previews nothing.
  (): DimensionPreview[] => [],
  async function previewDimension(
    slug: string,
    brandId: string,
    dimension: string,
  ): Promise<DimensionPreview[]> {
    if (!lookupTablesEnabled() || !isColumnDimension(dimension) || !UUID.test(brandId)) return [];
    const ctx = await requireWorkspace(slug);
    return inWorkspace(ctx, async (tx) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return [];
      const { from, to } = previewDays(brand.reportingTimeZone, appNow());
      return dimensionPreviews(tx, brandId, dimension, from, to, appNow());
    });
  },
  { operateAs: "read" },
);
