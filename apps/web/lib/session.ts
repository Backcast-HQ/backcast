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

export interface SignedInUser {
  id: string;
  email: string;
  name: string | null;
  /**
   * Signed in through their own session. Only their own requests count as them being active on
   * the members page; anyone acting as them (an operate-as session) must be `false`.
   */
  own: boolean;
}

/**
 * The signed-in user, or null. Read once per request. In an operate-as session (ADR 0030) it's the
 * member the session is for, whatever else the browser is signed in as; with a session's cookie
 * whose session is over, it redirects to clear the cookie.
 */
export const currentUser = cache(async (): Promise<SignedInUser | null> => {
  // Headers first: reading them marks the page as per-request, so `next build` never prerenders it
  // (and never needs the auth secrets).
  const requestHeaders = await headers();
  const operating = await currentOperateAs();
  // Staff acting as the member: never the member's own activity (memberships.last_active_at).
  if (operating) return { ...operating.user, own: false };
  // A session that ended leaves its cookie until it's cleared: until then, nobody, rather than
  // the staff member's own account where they think they're still the member.
  if (await staleOperateAs()) redirect(OPERATE_AS_CLEAR_PATH);
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { id, email, name } = session.user;
  // A session someone else started as them (Better Auth's impersonation marks it) isn't their own.
  const impersonated = (session.session as { impersonatedBy?: unknown }).impersonatedBy;
  return { id, email, name: name || null, own: !impersonated };
});

/**
 * The signed-in user; anyone else goes to sign-in, and comes back after to `next`, or by default
 * to the page they asked for (proxy.ts passes it on, so an expired session returns there too).
 * Call it in every page and action that reads tenant data, not only the layout: layouts don't run
 * again on brand-side navigation, and server actions skip them entirely.
 */
export async function requireUser(next?: string): Promise<SignedInUser> {
  const user = await currentUser();
  // Sign-in is on the shared host, which with workspace subdomains isn't this one.
  if (!user) redirect(sharedUrl(signInUrl(next ?? (await headers()).get(PATH_HEADER) ?? "/")));
  return user;
}
