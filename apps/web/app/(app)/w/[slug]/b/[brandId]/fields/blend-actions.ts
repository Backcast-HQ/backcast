"use server";

// Changes to a brand's blends (ADR 0042, Decision 4), behind BACKCAST_SOURCED_METRICS. Owners and
// admins only, as with fields, checked in the transaction that makes the change. Every definition
// is checked against the metric catalog by the semantic layer's `checkBlendDefinition`, which the db
// helpers require, so nothing it refuses is stored. Archiving hides a blend from pickers and keeps
// whatever reads it working; deleting is only for a blend nothing reads, no report, version of
// one or target (`deleteBlend` checks, in the same transaction). A ready-made blend Backcast
// offers (Decision 5) becomes a blend only when someone accepts it here.
import { BlendEdit, BlendInput, sourcedMetricsEnabled } from "@backcast/core";
import {
  acceptBlendOffer,
  BlendError,
  createBlend,
  declineBlendOffer,
  deleteBlend,
  getBlend,
  getBrand,
  listBlendOffers,
  setBlendArchived,
  updateBlend,
  type ScopedTx,
} from "@backcast/db";
import { checkBlendDefinition } from "@backcast/semantic";
import { revalidatePath } from "next/cache";
import { pointTargetsAtAcceptedBlend } from "../../../../../../../lib/blend-targets.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { settleOfferedBlend } from "../../../../../../../lib/source-migration.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface BlendActionResult {
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE = "That blend is gone. Reload the page.";

/**
 * Runs one change to a brand's blends. A server action can be called directly, so the flag, the
 * role and the brand are checked here, in the same transaction as the change. A `BlendError` (a
 * part the catalog refuses, a key that's taken) comes back as the form's error, after the
 * transaction has rolled back.
 */
async function changeBlends(
  slug: string,
  brandId: string,
  change: (tx: ScopedTx, who: { workspaceId: string; userId: string }) => Promise<string | null>,
): Promise<BlendActionResult> {
  if (!sourcedMetricsEnabled()) return { error: "Blends aren't turned on for this install." };
  const ctx = await requireWorkspace(slug);
  if (typeof brandId !== "string" || !UUID.test(brandId)) {
    return { error: "This brand is gone or archived." };
  }
  try {
    const error = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "Only the workspace's owners and admins can change blends.";
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      return change(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id });
    });
    if (error) return { error };
  } catch (error) {
    if (error instanceof BlendError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return {};
}

/** The brand's own blend of that id, or null: never another brand's, nor a template. */
async function ownBlend(tx: ScopedTx, brandId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const blend = await getBlend(tx, id);
  return blend?.brandId === brandId ? blend : null;
}

const BAD_DRAFT = "That blend can't be saved as it is. Reload the page and try again.";

/** Makes a blend for the brand from the editor's draft. A key the brand already has is refused. */
export const addBlend = workspaceAction(
  asError,
  async function addBlend(
    slug: string,
    brandId: string,
    draft: BlendInput,
  ): Promise<BlendActionResult> {
    const parsed = BlendInput.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    return changeBlends(slug, brandId, async (tx, who) => {
      await createBlend(tx, { ...who, brandId, blend: parsed.data }, checkBlendDefinition);
      return null;
    });
  },
  { operateAs: "write" },
);

/**
 * Changes the brand's blend: its label, direction and parts. Its key stays, so the editor's draft
 * may carry it, and it's ignored.
 */
export const editBlend = workspaceAction(
  asError,
  async function editBlend(
    slug: string,
    brandId: string,
    blendId: string,
    draft: BlendEdit & { key?: string },
  ): Promise<BlendActionResult> {
    const parsed = BlendEdit.safeParse(
      typeof draft === "object" && draft !== null
        ? { label: draft.label, direction: draft.direction, definition: draft.definition }
        : draft,
    );
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    return changeBlends(slug, brandId, async (tx, who) => {
      if (!(await ownBlend(tx, brandId, blendId))) return GONE;
      return (await updateBlend(tx, blendId, who.userId, parsed.data, checkBlendDefinition))
        ? null
        : GONE;
    });
  },
  { operateAs: "write" },
);

/** Archives the brand's blend, or brings it back. Whatever reads it keeps working. */
export const archiveBlend = workspaceAction(
  asError,
  async function archiveBlend(
    slug: string,
    brandId: string,
    blendId: string,
    archived: boolean,
  ): Promise<BlendActionResult> {
    if (typeof archived !== "boolean") return { error: BAD_DRAFT };
    return changeBlends(slug, brandId, async (tx, who) => {
      if (!(await ownBlend(tx, brandId, blendId))) return GONE;
      return (await setBlendArchived(tx, blendId, who.userId, archived)) ? null : GONE;
    });
  },
  { operateAs: "write" },
);

/**
 * Deletes the brand's blend and its change log, only while no report, version of one or target
 * reads it: otherwise `deleteBlend` refuses with what reads it, and the blend stays. An
 * operate-as session never deletes (ADR 0030), so it can't run this.
 */
export const removeBlend = workspaceAction(
  asError,
  async function removeBlend(
    slug: string,
    brandId: string,
    blendId: string,
  ): Promise<BlendActionResult> {
    return changeBlends(slug, brandId, async (tx) => {
      if (!(await ownBlend(tx, brandId, blendId))) return GONE;
      return (await deleteBlend(tx, blendId)) ? null : GONE;
    });
  },
);

/**
 * Saves a copy of the brand's blend as a workspace template, which every brand can copy. A part
 * tied to this brand's sheet or file can't be in a template, and `checkBlend` says so.
 */
export const shareBlend = workspaceAction(
  asError,
  async function shareBlend(
    slug: string,
    brandId: string,
    blendId: string,
  ): Promise<BlendActionResult> {
    return changeBlends(slug, brandId, async (tx, who) => {
      const blend = await ownBlend(tx, brandId, blendId);
      if (!blend) return GONE;
      const { key, label, direction, definition } = blend;
      await createBlend(
        tx,
        { ...who, brandId: null, blend: { key, label, direction, definition } },
        checkBlendDefinition,
      );
      return null;
    });
  },
);

/** Copies a workspace template into the brand. The copy is the brand's own from then on. */
export const copyBlendTemplate = workspaceAction(
  asError,
  async function copyBlendTemplate(
    slug: string,
    brandId: string,
    templateId: string,
  ): Promise<BlendActionResult> {
    return changeBlends(slug, brandId, async (tx, who) => {
      const template =
        typeof templateId === "string" && UUID.test(templateId)
          ? await getBlend(tx, templateId)
          : null;
      if (!template || template.brandId !== null || template.archivedAt !== null) {
        return "That template is gone. Reload the page.";
      }
      const { key, label, direction, definition } = template;
      await createBlend(
        tx,
        { ...who, brandId, blend: { key, label, direction, definition } },
        checkBlendDefinition,
      );
      return null;
    });
  },
);

const OFFER_GONE = "That offer was accepted or declined already. Reload the page.";

/** The brand's open offer of that id, or undefined: never another brand's. */
async function ownOpenOffer(tx: ScopedTx, brandId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return undefined;
  return (await listBlendOffers(tx, brandId, "open")).find((o) => o.id === id);
}

/**
 * Accepts a ready-made blend Backcast offered the brand: it becomes the brand's own blend, made by
 * this member and marked as from its template, with its parts checked by `checkBlend` again. The
 * brand's targets on the total it stands for, unmeasured while that total added several sources,
 * read the blend from then on (`pointTargetsAtAcceptedBlend`).
 */
export const acceptOffer = workspaceAction(
  asError,
  async function acceptOffer(
    slug: string,
    brandId: string,
    offerId: string,
  ): Promise<BlendActionResult> {
    return changeBlends(slug, brandId, async (tx, who) => {
      const offer = await ownOpenOffer(tx, brandId, offerId);
      if (!offer) return OFFER_GONE;
      if (!(await acceptBlendOffer(tx, offerId, who.userId, checkBlendDefinition)))
        return OFFER_GONE;
      const today = appNow().toISOString().slice(0, 10);
      const blend = { ...offer, key: offer.blend.key };
      await pointTargetsAtAcceptedBlend(tx, brandId, blend, today, who.userId);
      // Reports the move to sources offered it in read it where the old metric was.
      await settleOfferedBlend(tx, brandId, blend.key, "accepted", who.userId);
      return null;
    });
  },
  { operateAs: "write" },
);

/**
 * Declines a ready-made blend Backcast offered the brand. It's recorded, so it isn't offered again
 * unless the brand gains a source the blend would read.
 */
export const declineOffer = workspaceAction(
  asError,
  async function declineOffer(
    slug: string,
    brandId: string,
    offerId: string,
  ): Promise<BlendActionResult> {
    return changeBlends(slug, brandId, async (tx, who) => {
      const offer = await ownOpenOffer(tx, brandId, offerId);
      if (!offer) return OFFER_GONE;
      if (!(await declineBlendOffer(tx, offerId, who.userId))) return OFFER_GONE;
      // Reports the move to sources offered it in keep the parts, without the notice.
      await settleOfferedBlend(tx, brandId, offer.blend.key, "declined", who.userId);
      return null;
    });
  },
  { operateAs: "write" },
);
