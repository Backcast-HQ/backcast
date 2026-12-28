import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.ts";
import { signInUrl } from "./auth-messages.ts";
import { currentOperateAs, staleOperateAs } from "./operate-as.ts";
import { OPERATE_AS_CLEAR_PATH } from "./operate-as-cookie.ts";
import { PATH_HEADER } from "./path-header.ts";
import { sharedUrl } from "./workspace-hosts.ts";
import { currentCustomHost, heldSession } from "./workspace-session.ts";

export interface SignedInUser {
  id: string;
  email: string;
  name: string | null;
  /**
   * Signed in through their own session. Only their own requests count as them being active on
   * the members page; anyone acting as them (an operate-as session) must be `false`.
   */
  own: boolean;
  /**
   * The one workspace this sign-in opens, or null for every one they belong to. Set on a custom
   * domain (ADR 0063), whose DNS someone else controls. Nothing outside that workspace is theirs to
   * reach with it: test/workspace-session-reach.test.ts lists everything that asks who is signed in
   * without asking for a workspace.
   */
  onlyWorkspace: string | null;
}

/**
 * The signed-in user, or null. Read once per request. In an operate-as session (ADR 0030) it's the
 * member the session is for, whatever else the browser is signed in as; with a session's cookie
 * whose session is over, it redirects to clear the cookie.
 *
 * On a custom domain (ADR 0063) only a session made for that domain counts, never Better Auth's or
 * an operate-as one, whatever cookies the browser sends.
 */
export const currentUser = cache(async (): Promise<SignedInUser | null> => {
  // Headers first: reading them marks the page as per-request, so `next build` never prerenders it
  // (and never needs the auth secrets).
  const requestHeaders = await headers();
  if (await currentCustomHost()) {
    const held = await heldSession();
    return held ? { ...held.user, own: true, onlyWorkspace: held.workspaceId } : null;
  }
  const operating = await currentOperateAs();
  // Staff acting as the member: never the member's own activity (memberships.last_active_at).
  // myWorkspaces holds a session to its workspace itself, and actions refuse it by name.
  if (operating) return { ...operating.user, own: false, onlyWorkspace: null };
  // A session that ended leaves its cookie until it's cleared: until then, nobody, rather than
  // the staff member's own account where they think they're still the member.
  if (await staleOperateAs()) redirect(OPERATE_AS_CLEAR_PATH);
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { id, email, name } = session.user;
  // A session someone else started as them (Better Auth's impersonation marks it) isn't their own.
  const impersonated = (session.session as { impersonatedBy?: unknown }).impersonatedBy;
  return { id, email, name: name || null, own: !impersonated, onlyWorkspace: null };
});

/**
 * The signed-in user; anyone else goes to sign-in, and comes back after to `next`, or by default
 * to the page they asked for (proxy.ts passes it on, so an expired session returns there too).
 * Call it in every page and action that reads tenant data, not only the layout: layouts don't run
 * again on brand-side navigation, and server actions skip them entirely.
 */
export async function requireUser(next?: string): Promise<SignedInUser> {
  const user = await currentUser();
  // On a custom domain, by that domain's own /sign-in, which knows the way back: its pages' paths
  // are all it passes on.
  if (!user && (await currentCustomHost())) {
    redirect(signInUrl((await headers()).get(PATH_HEADER) ?? "/"));
  }
  // Sign-in is on the shared host, which with workspace subdomains isn't this one.
  if (!user) redirect(sharedUrl(signInUrl(next ?? (await headers()).get(PATH_HEADER) ?? "/")));
  return user;
}
