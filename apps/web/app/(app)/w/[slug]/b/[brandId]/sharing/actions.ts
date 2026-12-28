"use server";

// Share link actions (ADR 0020), used by a saved report's Share and the share link cards. They stay
// at this path, the old Sharing tab's, though the tab is now only a redirect to Reports.

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { appNow } from "../../../../../../../lib/clock.ts";
import { getVault } from "../../../../../../../lib/db.ts";
import {
  NewShareLinkForm,
  ShareLinkRef,
  type ShareLinkField,
} from "../../../../../../../lib/share-link-forms.ts";
import {
  copyLink,
  makeShareLink,
  revokeLink,
  SHARE_REFUSED,
} from "../../../../../../../lib/share-links.ts";
import { shareLinkUrl } from "../../../../../../../lib/workspace-links.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";
import { listShareLinks } from "@backcast/db";

export interface NewShareLinkState extends ActionResult {
  /** The link: a path on this host, or an absolute URL on the shared host. Never logged. */
  url?: string;
  /** The made link's id, to mark it as new in the list. Not secret: the list shows it too. */
  linkId?: string;
  field?: ShareLinkField;
  /** What was typed, kept after an error. */
  label?: string;
  through?: string;
}

const typed = (form: FormData) => {
  const label = form.get("label");
  const through = form.get("through");
  return {
    ...(typeof label === "string" ? { label } : {}),
    ...(typeof through === "string" ? { through } : {}),
  };
};

// The Reports page lists older brand links, and each saved report's page its own.
const pagesFor = (slug: string, brandId: string) =>
  revalidatePath(`/w/${slug}/b/${brandId}/reports`, "layout");

/**
 * Makes a share link to a saved report (ADR 0020), for an owner or admin: the role is read in the
 * same transaction as the insert. The form takes no other kind, so brand links can't be made any
 * more. A change to the workspace, so a read-only one refuses it.
 */
export const createShareLinkAction = workspaceAction(
  asError,
  async function createShareLinkAction(
    _prev: NewShareLinkState,
    form: FormData,
  ): Promise<NewShareLinkState> {
    const parsed = NewShareLinkForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field === "label" || field === "through") {
        return { error: issue?.message ?? "Check the form.", field, ...typed(form) };
      }
      notFound();
    }
    const { slug, ...input } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(
      ctx,
      (tx, role) =>
        makeShareLink(
          tx,
          getVault(),
          { workspaceId: ctx.workspace.id, userId: ctx.user.id, role },
          input,
          appNow(),
        ),
      { hold: true },
    );
    if (!result.ok) {
      return {
        error: result.error,
        ...(result.field ? { field: result.field } : {}),
        ...typed(form),
      };
    }
    pagesFor(slug, input.brandId);
    return { url: await shareLinkUrl(ctx.workspace, result.token), linkId: result.linkId };
  },
);

export interface CopyShareLinkResult extends ActionResult {
  /** The link again, as when it was made. */
  url?: string;
}

/**
 * A live link's address again, from its sealed copy, for whoever may see it. Changes nothing, so a
 * read-only workspace allows it.
 */
export const copyShareLinkAction = workspaceAction(
  asError,
  async function copyShareLinkAction(form: FormData): Promise<CopyShareLinkResult> {
    const parsed = ShareLinkRef.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, linkId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const token = await inWorkspace(ctx, (tx, role) =>
      copyLink(
        tx,
        getVault(),
        { workspaceId: ctx.workspace.id, userId: ctx.user.id, role },
        linkId,
        appNow(),
      ),
    );
    return token
      ? { url: await shareLinkUrl(ctx.workspace, token) }
      : { error: "This link has stopped working. Make a new one." };
  },
  { allowReadOnly: () => true },
);

/**
 * Revokes a link at once, for an owner or admin, the role read in the same transaction. Stays open
 * in a read-only workspace, like leaving: a team must always be able to cut off access.
 */
export const revokeShareLinkAction = workspaceAction(
  asError,
  async function revokeShareLinkAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = ShareLinkRef.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, brandId, linkId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      const who = { workspaceId: ctx.workspace.id, userId: ctx.user.id, role };
      const revoked = await revokeLink(tx, who, linkId, appNow());
      if (revoked !== true) return revoked;
      const link = (await listShareLinks(tx, ctx.workspace.id, brandId)).find(
        (l) => l.linkId === linkId,
      );
      return { label: link?.label ?? null };
    });
    if (outcome === "forbidden") return { error: SHARE_REFUSED };
    pagesFor(slug, brandId);
    if (outcome === false) return { done: "That link had already stopped working." };
    return {
      done: outcome.label
        ? `Share link ${quoted(outcome.label)} revoked. It no longer works.`
        : "Share link revoked. It no longer works.",
    };
  },
  { allowReadOnly: () => true },
);
