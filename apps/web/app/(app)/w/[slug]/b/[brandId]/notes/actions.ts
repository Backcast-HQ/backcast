"use server";

// A brand's notes (ADR 0053, section 2): added from the Notes list or a chart, edited and deleted
// with a change log, and an assistant's note draft accepted. Any member may write internal ones; only
// owners and admins share a note, or change or delete a shared one. The brand and the role are
// checked in the transaction that makes the change. An operate-as session writes none (ADR 0030): a shared note reaches those the brand
// reports to, as sharing a target does, which a session never may.
import {
  acceptAiDraft,
  asPerson,
  createBrandNote,
  deleteBrandNote,
  getBrand,
  NoteError,
  openAiDraft,
  updateBrandNote,
  type ScopedTx,
} from "@backcast/db";
import type { NoteInput } from "@backcast/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../../lib/workspace.ts";
import { canShareNotes, noteInputOf, sameNoteDraft } from "../../../../../../../lib/notes.ts";
import { type ActionResult } from "../../../../../../../lib/action-result.ts";

export type NoteResult = ActionResult;

const brandId = z.guid();
const noteId = z.guid();
const GONE = "That note is gone: someone deleted it. Reload the page.";
const DRAFT_GONE =
  "That draft is gone: it was accepted, discarded or expired. Reload the page, or add the note yourself.";

/** Runs a change to a brand's notes: the brand must be the workspace's. */
async function changeNotes(
  slug: string,
  brand: string,
  change: (tx: ScopedTx, ctx: WorkspaceContext, mayShare: boolean) => Promise<string>,
): Promise<NoteResult> {
  const ctx = await requireWorkspace(slug);
  let done: string;
  try {
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!(await getBrand(tx, brand))) return { missing: true } as const;
      return { done: await change(tx, ctx, canShareNotes(role)) };
    });
    if ("missing" in outcome) return { error: "This brand is gone or archived." };
    done = outcome.done;
  } catch (error) {
    if (error instanceof NoteError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brand}`, "layout");
  return { done };
}

/** Adds a note to the brand. */
export const addNote = workspaceAction(
  asError,
  async function addNote(slug: string, brand: string, input: NoteInput): Promise<NoteResult> {
    if (!brandId.safeParse(brand).success)
      return { error: "That brand isn't one. Reload the page." };
    return changeNotes(slug, brand, async (tx, ctx, mayShare) => {
      await createBrandNote(tx, {
        brandId: brand,
        input: noteInputOf(input),
        by: ctx.user.id,
        mayShare,
      });
      return "Note added.";
    });
  },
);

/** Changes a note; what it said before stays in its change log. */
export const editNote = workspaceAction(
  asError,
  async function editNote(
    slug: string,
    brand: string,
    id: string,
    input: NoteInput,
  ): Promise<NoteResult> {
    if (!brandId.safeParse(brand).success || !noteId.safeParse(id).success) return { error: GONE };
    return changeNotes(slug, brand, async (tx, ctx, mayShare) => {
      const note = await updateBrandNote(tx, {
        brandId: brand,
        id,
        input: noteInputOf(input),
        by: ctx.user.id,
        mayShare,
      });
      if (!note) throw new NoteError(GONE);
      return "Note saved.";
    });
  },
);

/** Deletes a note: it leaves every chart, and its change log keeps what it said. */
export const deleteNote = workspaceAction(
  asError,
  async function deleteNote(slug: string, brand: string, id: string): Promise<NoteResult> {
    if (!brandId.safeParse(brand).success || !noteId.safeParse(id).success) return { error: GONE };
    return changeNotes(slug, brand, async (tx, ctx, mayShare) => {
      if (!(await deleteBrandNote(tx, { brandId: brand, id, by: ctx.user.id, mayShare }))) {
        throw new NoteError(GONE);
      }
      return "Note deleted.";
    });
  },
);

/**
 * Accepts the person's note draft (ADR 0037): the Notes list's own save on what they accept after
 * any changes, with every check again, and the draft marked accepted with the note it made, in one
 * transaction. Only the person it was drafted for may accept it, while it's open.
 */
export const acceptNoteDraft = workspaceAction(
  asError,
  async function acceptNoteDraft(
    slug: string,
    brand: string,
    draftId: string,
    input: NoteInput,
  ): Promise<NoteResult> {
    if (!brandId.safeParse(brand).success || !z.guid().safeParse(draftId).success) {
      return { error: DRAFT_GONE };
    }
    return changeNotes(slug, brand, async (tx, ctx, mayShare) => {
      const userId = ctx.user.id;
      const open = await asPerson(tx, userId, (p) =>
        openAiDraft(p, draftId, { userId, brandId: brand, kind: "note" }),
      );
      if (!open) throw new NoteError(DRAFT_GONE);
      const values = noteInputOf(input);
      const note = await createBrandNote(tx, {
        brandId: brand,
        input: values,
        by: userId,
        mayShare,
      });
      const accepted = await asPerson(tx, userId, (p) =>
        acceptAiDraft(p, draftId, {
          userId,
          resultId: note.id,
          edited: !sameNoteDraft(open.payload, values),
        }),
      );
      // Thrown, not returned: the note just made rolls back with it.
      if (!accepted) throw new NoteError(DRAFT_GONE);
      return "Note added.";
    });
  },
);
