import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.ts";
import { signInUrl } from "./auth-messages.ts";
import { PATH_HEADER } from "./path-header.ts";
import { sharedUrl } from "./workspace-hosts.ts";

export interface SignedInUser {
  id: string;
  email: string;
  name: string | null;
}

/** The signed-in user, or null. Read once per request. */
export const currentUser = cache(async (): Promise<SignedInUser | null> => {
  // Headers first: reading them marks the page as per-request, so `next build` never prerenders it
  // (and never needs the auth secrets).
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { id, email, name } = session.user;
  return { id, email, name: name || null };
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
