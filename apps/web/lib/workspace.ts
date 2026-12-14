import "server-only";
import {
  NotAMemberError,
  withMember,
  workspacesForUser,
  type MemberWorkspace,
  type MembershipRole,
  type ScopedTx,
} from "@backcast/db";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getDb } from "./db.ts";
import { currentOperateAs } from "./operate-as.ts";
import { requireUser, type SignedInUser } from "./session.ts";
import { workspaceUrl } from "./workspace-hosts.ts";

/**
 * The signed-in user's workspaces. Read once per request. In an operate-as session (ADR 0030),
 * only the session's workspace: the member's others are as closed as to a non-member.
 */
export const myWorkspaces = cache(async (userId: string): Promise<MemberWorkspace[]> => {
  const operating = await currentOperateAs();
  if (operating && operating.user.id !== userId) return [];
  const all = await workspacesForUser(getDb().tenant, userId);
  return operating ? all.filter((w) => w.id === operating.workspaceId) : all;
});

export interface WorkspaceContext {
  user: SignedInUser;
  workspace: MemberWorkspace;
  /** Every workspace the user belongs to, for the switcher. */
  workspaces: MemberWorkspace[];
}

/**
 * The signed-in user and the workspace at `/w/<slug>`. A workspace they don't belong to is a 404,
 * the same as one that doesn't exist, so the page says nothing about other tenants.
 */
export const requireWorkspace = cache(async (slug: string): Promise<WorkspaceContext> => {
  const user = await requireUser(workspaceUrl(slug));
  const workspaces = await myWorkspaces(user.id);
  const workspace = workspaces.find((w) => w.slug === slug);
  if (!workspace) notFound();
  return { user, workspace, workspaces };
});

/**
 * Reads the workspace's data as the user, checking membership again inside the transaction (it
 * may have been removed since the page started). Not a member: a 404. Every signed-in page load
 * and action passes here, so it's where the member is noted as active, when it's their own session.
 * A workspace scheduled for deletion (ADR 0039) is a 404 too, so no page's data is read from it
 * even where the layout's notice isn't drawn again (a tab open from before), unless `whileLocked`:
 * the layout, which draws the notice, and canceling or leaving.
 */
export async function inWorkspace<T>(
  ctx: WorkspaceContext,
  fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
  { whileLocked = false }: { whileLocked?: boolean } = {},
): Promise<T> {
  if (ctx.workspace.deleteAfter && !whileLocked) notFound();
  try {
    return await withMember(getDb().tenant, ctx.user.id, ctx.workspace.id, fn, {
      active: ctx.user.own,
    });
  } catch (error) {
    if (error instanceof NotAMemberError) notFound();
    throw error;
  }
}
