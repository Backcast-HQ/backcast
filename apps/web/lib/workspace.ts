import "server-only";
import {
  type AuditContext,
  NotAMemberError,
  withMember,
  workspacesForUser,
  type MemberWorkspace,
  type MembershipRole,
  type ScopedTx,
} from "@backcast/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auditLog } from "./audit.ts";
import { getDb } from "./db.ts";
import { currentOperateAs } from "./operate-as.ts";
import { currentUser, requireUser, type SignedInUser } from "./session.ts";
import { safeNext } from "./auth-messages.ts";
import { handoffTarget } from "./handoff.ts";
import { PATH_HEADER } from "./path-header.ts";
import { ssoRequired } from "./require-sso.ts";
import { SSO_NEEDED_PATH, ssoOn } from "./sso-on.ts";
import { publicUrl, sharedUrl, workspaceUrl } from "./workspace-hosts.ts";
import { currentCustomHost } from "./workspace-session.ts";

/**
 * The signed-in user's workspaces. Read once per request. In an operate-as session (ADR 0030),
 * only the session's workspace: the member's others are as closed as to a non-member. The same in a
 * session held to one workspace (ADR 0063).
 */
export const myWorkspaces = cache(async (userId: string): Promise<MemberWorkspace[]> => {
  const operating = await currentOperateAs();
  const me = await currentUser();
  if (me?.id !== userId) return [];
  const all = await workspacesForUser(getDb().tenant, userId);
  const held = operating?.workspaceId ?? me.onlyWorkspace;
  return held === null ? all : all.filter((w) => w.id === held);
});

export interface WorkspaceContext {
  user: SignedInUser;
  workspace: MemberWorkspace;
  /** Every workspace the user belongs to, for the switcher. */
  workspaces: MemberWorkspace[];
}

/**
 * Whether the workspace asks for its identity provider (ADR 0064) and this person didn't come through
 * it. Never of an owner, whose password is the way in when the provider breaks, nor of a host's staff
 * viewing as someone (ADR 0030), whose session the host started and answers for. Everything that opens
 * a workspace asks this: requireWorkspace does, and test/require-sso-reach.test.ts finds the rest.
 */
export async function ssoMissing(user: SignedInUser, workspace: MemberWorkspace): Promise<boolean> {
  if (workspace.role === "owner" || user.sso === workspace.id) return false;
  if (!(await ssoRequired(workspace))) return false;
  return (await currentOperateAs()) === null;
}

/** Said by an API route to someone ssoMissing is true of. */
export const SSO_NEEDED = "This workspace asks for your organization's sign-in. Reload the page.";

/** The workspace's provider, and back after to the page that was asked for on this host. */
async function ssoUrl(workspace: MemberWorkspace): Promise<string> {
  if (!ssoOn()) return sharedUrl(SSO_NEEDED_PATH);
  const at = await currentCustomHost();
  const asked = handoffTarget(safeNext((await headers()).get(PATH_HEADER) ?? "/"));
  const query = new URLSearchParams({ workspace: workspace.slug, next: asked.next });
  const host = at?.host ?? asked.host;
  if (host) query.set("host", host);
  // The shared host's full address, so it's the browser that goes (lib/handoff-paths.ts: leaveUrl).
  return publicUrl(`/auth/sso/start?${query.toString()}`, "http://localhost:3000").href;
}

/**
 * The signed-in user and the workspace at `/w/<slug>`. A workspace they don't belong to is a 404,
 * the same as one that doesn't exist, so the page says nothing about other tenants. One that asks for
 * its identity provider sends whoever hasn't been to it there (ADR 0064).
 */
export const requireWorkspace = cache(async (slug: string): Promise<WorkspaceContext> => {
  const user = await requireUser(workspaceUrl(slug));
  const workspaces = await myWorkspaces(user.id);
  const workspace = workspaces.find((w) => w.slug === slug);
  if (!workspace) notFound();
  if (await ssoMissing(user, workspace)) redirect(await ssoUrl(workspace));
  return { user, workspace, workspaces };
});

/**
 * Whose name a change in this request goes under in the workspace's audit log (ADR 0061): the
 * signed-in person's or, in an operate-as session, the staff member's, viewing as them. Null, and
 * nothing asked, when no host keeps logs.
 */
async function auditFor({ user, workspace }: WorkspaceContext): Promise<AuditContext | null> {
  const log = auditLog();
  if (!log.enabled) return null;
  const person = { userId: user.id, name: user.name, email: user.email };
  const operating = await currentOperateAs();
  return log.context(
    workspace,
    operating
      ? { kind: "staff", staffEmail: operating.staff.email, ...person }
      : { kind: "user", ...person },
  );
}

/**
 * Reads the workspace's data as the user, checking membership again inside the transaction (it
 * may have been removed since the page started). RLS holds them to their brands (ADR 0060): one
 * they don't have isn't found. Not a member: a 404. Every signed-in page load and action passes
 * here, so it's where the member is noted as active, when it's their own session.
 * A workspace scheduled for deletion (ADR 0039) is a 404 too, so no page's data is read from it
 * even where the layout's notice isn't drawn again (a tab open from before), unless `whileLocked`:
 * the layout, which draws the notice, and canceling or leaving. `hold` is for making a key, link or
 * invitation: a change to the person's access waits for it, and then revokes it if it must.
 *
 * A client (ADR 0060) gets a 404 too, unless `clients` lets them in: "read", in a transaction that
 * can change nothing, or "write", for leaving alone.
 */
export async function inWorkspace<T>(
  ctx: WorkspaceContext,
  fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
  {
    whileLocked = false,
    hold = false,
    clients,
  }: { whileLocked?: boolean; hold?: boolean; clients?: "read" | "write" } = {},
): Promise<T> {
  if (ctx.workspace.deleteAfter && !whileLocked) notFound();
  // Asked before the transaction, so a slow host never holds its locks.
  const audit = await auditFor(ctx);
  try {
    return await withMember(getDb().tenant, ctx.user.id, ctx.workspace.id, fn, {
      active: ctx.user.own,
      audit,
      hold,
      ...(clients ? { clients } : {}),
    });
  } catch (error) {
    if (error instanceof NotAMemberError) notFound();
    throw error;
  }
}
