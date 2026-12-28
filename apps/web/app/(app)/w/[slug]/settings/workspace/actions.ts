"use server";

import {
  cancelWorkspaceDeletion,
  listOperateAsSessions,
  memberRole,
  scheduleWorkspaceDeletion,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signInUrl } from "../../../../../../lib/auth-messages.ts";
import { getAuth } from "../../../../../../lib/auth.ts";
import { getSystemDb } from "../../../../../../lib/db.ts";
import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { canDeleteWorkspace, signedInRecently } from "../../../../../../lib/workspace-deletion.ts";
import { confirmsSlug } from "../../../../../../lib/workspace-deletion-copy.ts";
import { currentCustomHost, endHeldSession } from "../../../../../../lib/workspace-session.ts";
import { sharedUrl, workspacePath, workspaceUrl } from "../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../lib/action-result.ts";

export interface DeletionState extends ActionResult {
  /** The owner's sign-in grew too old while the dialog was open: it offers to sign in again. */
  signInAgain?: boolean;
}

const DeleteForm = z.object({ slug: z.string().min(1), confirm: z.string().max(200) });
const SlugForm = z.object({ slug: z.string().min(1) });

const settingsPage = (slug: string) => workspacePath(slug, "/settings/workspace");

/**
 * Schedules the workspace's deletion (ADR 0039): an owner, signed in within the last 15 minutes,
 * who typed the workspace's address. Works in a read-only workspace; never in a session as a
 * member. Ends any running session as a member, so the host hears it end.
 */
export const scheduleDeletionAction = workspaceAction(
  asError,
  async function scheduleDeletionAction(
    _prev: DeletionState,
    form: FormData,
  ): Promise<DeletionState> {
    const parsed = DeleteForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "Type the workspace's address to confirm." };
    const { slug, confirm } = parsed.data;
    const ctx = await requireWorkspace(slug);
    if (!confirmsSlug(confirm, ctx.workspace.slug)) {
      return { error: `Type ${ctx.workspace.slug} exactly to confirm.` };
    }
    if (!(await signedInRecently())) {
      return { signInAgain: true };
    }
    const running = await inWorkspace(ctx, async (tx, role) => {
      // Checked again inside the transaction: the role may have changed since the page loaded.
      if (!canDeleteWorkspace(role) || (await memberRole(tx, ctx.user.id)) !== "owner") {
        return null;
      }
      await scheduleWorkspaceDeletion(tx, ctx.workspace.id, ctx.user.id);
      return (await listOperateAsSessions(tx)).filter((s) => s.endedAt === null);
    });
    if (running === null) return { error: "Only an owner can delete this workspace." };
    for (const session of running) {
      await getSystemDb().operateAs.end(session.sessionId, "ended");
    }
    revalidatePath(workspacePath(slug), "layout");
    redirect(settingsPage(slug));
  },
  { allowReadOnly: () => true },
);

/** Cancels the workspace's scheduled deletion: any owner, until its time comes. */
export const cancelDeletionAction = workspaceAction(
  asError,
  async function cancelDeletionAction(
    _prev: DeletionState,
    form: FormData,
  ): Promise<DeletionState> {
    const parsed = SlugForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That couldn't be read. Reload the page." };
    const ctx = await requireWorkspace(parsed.data.slug);
    const outcome = await inWorkspace(
      ctx,
      async (tx, role) => {
        if (!canDeleteWorkspace(role)) return "forbidden" as const;
        return (await cancelWorkspaceDeletion(tx, ctx.workspace.id)) ? "done" : "late";
      },
      { whileLocked: true },
    );
    if (outcome === "forbidden") return { error: "Only an owner can cancel the deletion." };
    if (outcome === "late") {
      return { error: "It's too late to cancel: the deletion has started." };
    }
    revalidatePath(`/w/${ctx.workspace.slug}`, "layout");
    redirect(settingsPage(ctx.workspace.slug));
  },
  { allowReadOnly: () => true, allowLocked: () => true },
);

/**
 * Signs the owner out and back in, returning to this page, so their sign-in is recent enough to
 * delete the workspace.
 */
export const signInAgainAction = workspaceAction(
  asError,
  async function signInAgainAction(_prev: DeletionState, form: FormData): Promise<DeletionState> {
    const parsed = SlugForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That couldn't be read. Reload the page." };
    const ctx = await requireWorkspace(parsed.data.slug);
    // On a custom domain (ADR 0063), that's the sign-in this session came from.
    if (await currentCustomHost()) await endHeldSession();
    try {
      await getAuth().api.signOut({ headers: await headers() });
    } catch {
      // Already signed out, or the session broke: sign-in follows either way.
    }
    redirect(sharedUrl(signInUrl(workspaceUrl(ctx.workspace.slug, "/settings/workspace"))));
  },
  { allowReadOnly: () => true },
);
