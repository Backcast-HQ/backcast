"use server";

// Changes to a brand's lookups (ADR 0043, Decisions 6 and 7), unless BACKCAST_LOOKUP_TABLES is off.
// Owners and admins only, checked in the transaction that makes the change; an operate-as session
// with `write` (ADR 0030) may make and edit a brand's lookups, but never deletes one. The database
// helpers parse every shape with the core's Zod schemas and refuse what they reject. A lookup is
// saved whole, so a report never reads a half-typed list.
import {
  LookupEdit,
  LookupEntry,
  LookupInput,
  lookupTablesEnabled,
  MAX_LOOKUP_ENTRIES,
} from "@backcast/core";
import {
  createLookup,
  deleteLookup,
  getBrand,
  getLookup,
  listLookupChanges,
  listLookupEntries,
  LookupError,
  resetLookup,
  setLookupArchived,
  updateLookup,
  type ScopedTx,
} from "@backcast/db";
import { metricDefinition, unnamedValues } from "@backcast/semantic";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { lookupSources } from "../../../../../../../lib/lookups-data.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { addDays, todayIn } from "../../../../../../../lib/overview.ts";
import { stateBefore, UNNAMED_DAYS, type UnnamedView } from "../../../../../../../lib/lookups.ts";

export interface LookupActionResult {
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE = "That lookup is gone. Reload the page.";
const BAD_DRAFT = "That lookup can't be saved as it is. Reload the page and try again.";
const Entries = z.array(LookupEntry).max(MAX_LOOKUP_ENTRIES);

/**
 * Runs one change to a brand's lookups. A server action can be called directly, so the flag, the
 * role and the brand are checked here, in the same transaction as the change. A `LookupError` (a
 * key that's taken, a key listed twice, the limit) comes back as the form's error, after the
 * transaction has rolled back.
 */
async function changeLookups(
  slug: string,
  brandId: string,
  change: (tx: ScopedTx, who: { workspaceId: string; userId: string }) => Promise<string | null>,
): Promise<LookupActionResult> {
  if (!lookupTablesEnabled()) return { error: "Lookups aren't turned on for this install." };
  const ctx = await requireWorkspace(slug);
  if (typeof brandId !== "string" || !UUID.test(brandId)) {
    return { error: "This brand is gone or archived." };
  }
  try {
    const error = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "Only the workspace's owners and admins can change lookups.";
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      return change(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id });
    });
    if (error) return { error };
  } catch (error) {
    if (error instanceof LookupError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return {};
}

/** The brand's own lookup of that id, or null: never another brand's, nor a template. */
async function ownLookup(tx: ScopedTx, brandId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const lookup = await getLookup(tx, id);
  return lookup?.brandId === brandId ? lookup : null;
}

/**
 * Makes a lookup for the brand, with no entries yet, on a source and dimension the brand has: a
 * source in reports and a dimension its bindings carry.
 */
export const addLookup = workspaceAction(
  asError,
  async function addLookup(
    slug: string,
    brandId: string,
    draft: { key: string; label: string; source: string; dimension: string; fallback: unknown },
  ): Promise<LookupActionResult> {
    const parsed = LookupInput.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    return changeLookups(slug, brandId, async (tx, who) => {
      const offered = await lookupSources(tx, brandId);
      const source = offered.find((s) => s.source === parsed.data.source);
      if (!source?.dimensions.some((d) => d.key === parsed.data.dimension)) {
        return "The brand has no source in reports with that dimension.";
      }
      await createLookup(tx, who.workspaceId, brandId, parsed.data, [], who.userId);
      return null;
    });
  },
  { operateAs: "write" },
);

/**
 * Saves the brand's lookup whole: its label, its fallback and its entries as the draft holds
 * them. Only the changed rows are written, and one change row says what changed: `imported` when
 * the draft came from a paste or a file.
 */
export const saveLookup = workspaceAction(
  asError,
  async function saveLookup(
    slug: string,
    brandId: string,
    lookupId: string,
    // One plain object: the action guard reads every argument in full, and refuses an array.
    draft: LookupEdit & { entries: LookupEntry[]; imported: boolean },
  ): Promise<LookupActionResult> {
    if (typeof draft !== "object" || draft === null) return { error: BAD_DRAFT };
    const parsedEdit = LookupEdit.safeParse({ label: draft.label, fallback: draft.fallback });
    if (!parsedEdit.success) return { error: parsedEdit.error.issues[0]?.message ?? BAD_DRAFT };
    const parsedEntries = Entries.safeParse(draft.entries);
    if (!parsedEntries.success) return { error: BAD_DRAFT };
    const imported = draft.imported === true;
    return changeLookups(slug, brandId, async (tx, who) => {
      if (!(await ownLookup(tx, brandId, lookupId))) return GONE;
      const saved = await updateLookup(
        tx,
        lookupId,
        parsedEdit.data,
        parsedEntries.data,
        who.userId,
        imported ? "imported" : "edited",
      );
      return saved ? null : GONE;
    });
  },
  { operateAs: "write" },
);

/** Archives the brand's lookup, or brings it back. Archived, it still answers queries. */
export const archiveLookup = workspaceAction(
  asError,
  async function archiveLookup(
    slug: string,
    brandId: string,
    lookupId: string,
    archived: boolean,
  ): Promise<LookupActionResult> {
    if (typeof archived !== "boolean") return { error: BAD_DRAFT };
    return changeLookups(slug, brandId, async (tx, who) => {
      if (!(await ownLookup(tx, brandId, lookupId))) return GONE;
      return (await setLookupArchived(tx, lookupId, archived, who.userId)) ? null : GONE;
    });
  },
  { operateAs: "write" },
);

/**
 * Deletes the brand's lookup, its entries and its change log, only while no field reads it:
 * otherwise `deleteLookup` refuses, naming the field. An operate-as session never deletes.
 */
export const removeLookup = workspaceAction(
  asError,
  async function removeLookup(
    slug: string,
    brandId: string,
    lookupId: string,
  ): Promise<LookupActionResult> {
    return changeLookups(slug, brandId, async (tx) => {
      if (!(await ownLookup(tx, brandId, lookupId))) return GONE;
      return (await deleteLookup(tx, lookupId)) ? null : GONE;
    });
  },
);

/**
 * A lookup's values without a name over the last 90 complete days (ADR 0043, Decision 7), ranked
 * by its dimension's ranking input on its own source. It only reads, so anyone in the workspace,
 * and an operate-as session, may run it. Null when there's nothing to rank them by.
 */
export const unnamedLookupValues = workspaceAction(
  // A refused call lists nothing.
  (): UnnamedView | null => null,
  async function unnamedLookupValues(
    slug: string,
    brandId: string,
    lookupId: string,
  ): Promise<UnnamedView | null> {
    if (!lookupTablesEnabled() || typeof brandId !== "string" || !UUID.test(brandId)) return null;
    const ctx = await requireWorkspace(slug);
    return inWorkspace(ctx, async (tx) => {
      const brand = await getBrand(tx, brandId);
      const lookup = brand ? await ownLookup(tx, brandId, lookupId) : null;
      if (!brand || !lookup) return null;
      const to = addDays(todayIn(brand.reportingTimeZone, appNow()), -1);
      const from = addDays(to, -(UNNAMED_DAYS - 1));
      const entries = await listLookupEntries(tx, lookup.id);
      const found = await unnamedValues(
        tx,
        brandId,
        { source: lookup.source, dimension: lookup.dimension, entries },
        from,
        to,
        appNow(),
      );
      if (!found) return null;
      const metric = metricDefinition(found.metric);
      return {
        ...found,
        metricLabel: metric?.label ?? found.metric,
        unit: metric?.unit ?? "count",
      };
    });
  },
  { operateAs: "read" },
);

/**
 * Undoes one change from a lookup's log (ADR 0043, Decision 6): saves the lookup as it was just
 * before it, as a new change, so the log keeps both. Refused when the change made the lookup, or
 * it or a later one changed more entries than the log lists.
 */
export const undoLookupChange = workspaceAction(
  asError,
  async function undoLookupChange(
    slug: string,
    brandId: string,
    lookupId: string,
    changeId: string,
  ): Promise<LookupActionResult> {
    if (typeof changeId !== "string" || !UUID.test(changeId)) return { error: BAD_DRAFT };
    return changeLookups(slug, brandId, async (tx, who) => {
      const lookup = await ownLookup(tx, brandId, lookupId);
      if (!lookup) return GONE;
      const now = {
        label: lookup.label,
        fallback: lookup.fallback,
        entries: await listLookupEntries(tx, lookup.id),
      };
      const before = stateBefore(now, await listLookupChanges(tx, lookup.id), changeId);
      if (!before) return "That change can't be undone. Edit the list instead.";
      const { label, fallback, entries } = before;
      return (await updateLookup(tx, lookup.id, { label, fallback }, entries, who.userId))
        ? null
        : GONE;
    });
  },
  { operateAs: "write" },
);

/**
 * Copies the brand's lookup to another source's dimension (ADR 0043, Decision 2): a new lookup
 * with the same entries and fallback, independent from then on, with its own log.
 */
export const copyLookup = workspaceAction(
  asError,
  async function copyLookup(
    slug: string,
    brandId: string,
    lookupId: string,
    draft: { key: string; label: string; source: string; dimension: string; fallback: unknown },
  ): Promise<LookupActionResult> {
    const parsed = LookupInput.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    return changeLookups(slug, brandId, async (tx, who) => {
      const lookup = await ownLookup(tx, brandId, lookupId);
      if (!lookup) return GONE;
      if (parsed.data.source === lookup.source) return "Pick another source to copy it to.";
      const offered = await lookupSources(tx, brandId);
      const source = offered.find((s) => s.source === parsed.data.source);
      if (!source?.dimensions.some((d) => d.key === parsed.data.dimension)) {
        return "The brand has no source in reports with that dimension.";
      }
      const entries = await listLookupEntries(tx, lookup.id);
      await createLookup(tx, who.workspaceId, brandId, parsed.data, entries, who.userId);
      return null;
    });
  },
  { operateAs: "write" },
);

/**
 * Saves a copy of the brand's lookup as a workspace lookup (ADR 0043, Decision 6), which every
 * brand with its source and no lookup of its key then reads. Not a session's to do (ADR 0030).
 */
export const shareLookup = workspaceAction(
  asError,
  async function shareLookup(
    slug: string,
    brandId: string,
    lookupId: string,
  ): Promise<LookupActionResult> {
    return changeLookups(slug, brandId, async (tx, who) => {
      const lookup = await ownLookup(tx, brandId, lookupId);
      if (!lookup) return GONE;
      const { key, label, source, dimension, fallback } = lookup;
      if (source.startsWith("connection:")) {
        return "A lookup on one brand's sheet or file can't be shared with every brand.";
      }
      const entries = await listLookupEntries(tx, lookup.id);
      await createLookup(
        tx,
        who.workspaceId,
        null,
        LookupInput.parse({ key, label, source, dimension, fallback }),
        entries,
        who.userId,
      );
      return null;
    });
  },
);

/**
 * Makes the brand its own copy of a workspace lookup it inherits, to change for this brand only.
 * The copy overrides the workspace's from then on; Reset removes it.
 */
export const overrideLookupTemplate = workspaceAction(
  asError,
  async function overrideLookupTemplate(
    slug: string,
    brandId: string,
    templateId: string,
  ): Promise<LookupActionResult> {
    return changeLookups(slug, brandId, async (tx, who) => {
      const template =
        typeof templateId === "string" && UUID.test(templateId)
          ? await getLookup(tx, templateId)
          : null;
      if (!template || template.brandId !== null) return "That workspace lookup is gone.";
      const { key, label, source, dimension, fallback } = template;
      const entries = await listLookupEntries(tx, template.id);
      await createLookup(
        tx,
        who.workspaceId,
        brandId,
        LookupInput.parse({ key, label, source, dimension, fallback }),
        entries,
        who.userId,
      );
      return null;
    });
  },
);

/**
 * Resets the brand's lookup to the workspace lookup of its key: the brand's own copy, its entries
 * and its log go, and the workspace's applies again. Not a session's to do.
 */
export const resetLookupToTemplate = workspaceAction(
  asError,
  async function resetLookupToTemplate(
    slug: string,
    brandId: string,
    lookupId: string,
  ): Promise<LookupActionResult> {
    return changeLookups(slug, brandId, async (tx) => {
      if (!(await ownLookup(tx, brandId, lookupId))) return GONE;
      return (await resetLookup(tx, lookupId))
        ? null
        : "There's no workspace lookup to go back to.";
    });
  },
);
