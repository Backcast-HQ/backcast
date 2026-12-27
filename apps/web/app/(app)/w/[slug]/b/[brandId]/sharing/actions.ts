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
import { sharedUrl } from "../../../../../../../lib/workspace-hosts.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface NewShareLinkState {
  /** The link: a path on this host, or an absolute URL on the shared host. Never logged. */
  url?: string;
  /** The made link's id, to mark it as new in the list. Not secret: the list shows it too. */
  linkId?: string;
  error?: string;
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

/** The shared host serves every link, so a workspace's own host never shows in one. */
const linkUrl = (token: string) => sharedUrl(`/r/${token}`);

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
    return { url: linkUrl(result.token), linkId: result.linkId };
  },
);

export type CopyShareLinkResult = { url: string } | { error: string };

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
      ? { url: linkUrl(token) }
      : { error: "This link has stopped working. Make a new one." };
  },
  { allowReadOnly: () => true },
);

export interface RevokeShareLinkState {
  /** Whether this revoke stopped the link; false if it had already stopped. */
  revoked?: boolean;
  error?: string;
}

/**
 * Revokes a link at once, for an owner or admin, the role read in the same transaction. Stays open
 * in a read-only workspace, like leaving: a team must always be able to cut off access.
 */
export const revokeShareLinkAction = workspaceAction(
  asError,
  async function revokeShareLinkAction(
    _prev: RevokeShareLinkState,
    form: FormData,
  ): Promise<RevokeShareLinkState> {
    const parsed = ShareLinkRef.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, brandId, linkId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const revoked = await inWorkspace(ctx, (tx, role) =>
      revokeLink(
        tx,
        { workspaceId: ctx.workspace.id, userId: ctx.user.id, role },
        linkId,
        appNow(),
      ),
    );
    if (revoked === "forbidden") return { error: SHARE_REFUSED };
    pagesFor(slug, brandId);
    return { revoked };
  },
  { allowReadOnly: () => true },
);
