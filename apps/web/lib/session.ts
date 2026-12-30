import "server-only";
import type { HostSignIn } from "@backcast/plugin-api";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.ts";
import { signInUrl } from "./auth-messages.ts";
import { currentOperateAs, staleOperateAs } from "./operate-as.ts";
import { OPERATE_AS_CLEAR_PATH } from "./operate-as-cookie.ts";
import { PATH_HEADER } from "./path-header.ts";
import { ssoOn } from "./sso-on.ts";
import { sharedUrl } from "./workspace-hosts.ts";
import { servesOne } from "./places.ts";
import {
  currentCustomHost,
  currentPlace,
  heldSession,
  leaveCustomHost,
  type HeldSession,
} from "./workspace-session.ts";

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
   * domain (ADR 0063), whose DNS someone else controls, and for someone an identity provider signed
   * in (ADR 0064), which its customer controls. Nothing outside that workspace is theirs to
   * reach with it: test/workspace-session-reach.test.ts lists everything that asks who is signed in
   * without asking for a workspace.
   */
  onlyWorkspace: string | null;
  /**
   * The workspace whose identity provider they came through (ADR 0064), or null. With a full
   * sign-in beside it in the same browser, both hold: every workspace, and that one by its provider.
   */
  sso: string | null;
}

/**
 * This request's headers, to find its sign-in by. When an action has just given the browser a new
 * sign-in (a changed password does, ADR 0065), the page Next draws in the same request still has the
 * old cookie in its headers, and the new one only in the jar.
 */
export async function signInHeaders(): Promise<Headers> {
  const asked = await headers();
  const jar = (await cookies()).toString();
  if (!jar || jar === asked.get("cookie")) return asked;
  const now = new Headers(asked);
  now.set("cookie", jar);
  return now;
}

/** Someone held to one workspace, as the signed-in user. */
const asHeld = (held: HeldSession): SignedInUser => ({
  ...held.user,
  own: true,
  onlyWorkspace: held.workspaceId,
  sso: held.providerId === null ? null : held.workspaceId,
});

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
  await headers();
  if (await currentCustomHost()) {
    const held = await heldSession();
    return held ? asHeld(held) : null;
  }
  const operating = await currentOperateAs();
  // Staff acting as the member: never the member's own activity (memberships.last_active_at).
  // myWorkspaces holds a session to its workspace itself, and actions refuse it by name.
  if (operating) return { ...operating.user, own: false, onlyWorkspace: null, sso: null };
  // A session that ended leaves its cookie until it's cleared: until then, nobody, rather than
  // the staff member's own account where they think they're still the member.
  if (await staleOperateAs()) redirect(OPERATE_AS_CLEAR_PATH);
  const held = await heldSession();
  // On the workspace's own host only that workspace opens, so its own session says who.
  if (held && servesOne(await currentPlace())) return asHeld(held);
  const session = await getAuth().api.getSession({ headers: await signInHeaders() });
  if (!session) return held ? asHeld(held) : null;
  const { id, email, name } = session.user;
  // Two people in one browser, on the shared host: the full sign-in is who they are.
  const sso = held?.providerId && held.user.id === id ? held.workspaceId : null;
  // A session someone else started as them (Better Auth's impersonation marks it) isn't their own.
  const impersonated = (session.session as { impersonatedBy?: unknown }).impersonatedBy;
  return { id, email, name: name || null, own: !impersonated, onlyWorkspace: null, sso };
});

/**
 * The signed-in user; anyone else goes to sign-in, and comes back after to `next`, or by default
 * to the page they asked for (proxy.ts passes it on, so an expired session returns there too).
 * Call it in every page and action that reads tenant data, not only the layout: layouts don't run
 * again on brand-side navigation, and server actions skip them entirely.
 */
export async function requireUser(next?: string): Promise<SignedInUser> {
  const user = await currentUser();
  if (!user) {
    // From a custom domain, with the page's path there as the only way back.
    const at = await currentCustomHost();
    if (at) redirect(leaveCustomHost(at, (await headers()).get(PATH_HEADER) ?? "/"));
  }
  // Sign-in is on the shared host, which with workspace subdomains isn't this one.
  if (!user) redirect(sharedUrl(signInUrl(next ?? (await headers()).get(PATH_HEADER) ?? "/")));
  return user;
}

/** A sign-in on the shared host, to tie something there to or to hand on to another host. */
export interface SharedSignIn {
  userId: string;
  /** Its own id, whichever kind it is. */
  sessionId: string;
  source: { signInId: string } | { heldId: string };
}

/**
 * The shared host's sign-in for work in one workspace, or null: the provider's session when that's
 * this workspace's and its person is who's signed in, and otherwise the full one. One held to another
 * workspace is nothing to this one.
 */
export async function sharedSignIn(
  requestHeaders: Headers,
  workspaceId: string | null,
): Promise<SharedSignIn | null> {
  const held = ssoOn() ? await heldSession() : null;
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  const mine = held && (workspaceId === null ? !session : held.workspaceId === workspaceId);
  if (mine && (!session || session.user.id === held.user.id)) {
    const { sessionId } = held;
    return { userId: held.user.id, sessionId, source: { heldId: sessionId } };
  }
  if (!session || (session.session as { impersonatedBy?: unknown }).impersonatedBy) return null;
  const { id } = session.session;
  return { userId: session.user.id, sessionId: id, source: { signInId: id } };
}

/**
 * Whom a request's cookies sign in on the shared host, for a page a host serves there itself (GET
 * /api/signed-in, ADR 0064). Never an operate-as session: that's staff looking at the app as a member,
 * and nothing of the member's outside it is theirs.
 */
export async function hostSignIn(requestHeaders: Headers): Promise<HostSignIn | null> {
  const held = ssoOn() ? await heldSession() : null;
  const workspace = held && { id: held.workspaceId, slug: held.workspaceSlug };
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) {
    return (
      held && { user: held.user, onlyWorkspace: workspace, sso: held.providerId ? workspace : null }
    );
  }
  if ((session.session as { impersonatedBy?: unknown }).impersonatedBy) return null;
  const { id, email, name } = session.user;
  // Two people in one browser: the full sign-in is who they are (currentUser).
  const sso = held?.providerId && held.user.id === id ? workspace : null;
  return { user: { id, email, name: name || null }, onlyWorkspace: null, sso };
}
