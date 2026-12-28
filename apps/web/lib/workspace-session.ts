// The session held to one workspace that a request brings, on a custom domain (ADR 0063) or through
// an identity provider (ADR 0064). This is
// the one place the web app reads its cookie; currentUser and myWorkspaces ask here, so who is
// signed in and the one workspace they can open follow from the same lookup.
import "server-only";
import type { HeldSession } from "@backcast/db";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { matchCustomHost, type CustomHost } from "./custom-host.ts";
import { getSystemDb } from "./db.ts";
import { leaveUrl } from "./handoff-paths.ts";
import { placeAt, type Place } from "./places.ts";
import { ssoOn } from "./sso-on.ts";
import { workspaceSessionCookieName } from "./workspace-session-cookie.ts";

export type { HeldSession };

/** The custom domain this request is on, or null. Read once per request. */
export const currentCustomHost = cache(async (): Promise<CustomHost | null> =>
  matchCustomHost((await headers()).get("host")),
);

/** Where this request is, for a session that opens one workspace; null where none counts. */
export const currentPlace = cache(async (): Promise<Place | null> =>
  placeAt((await headers()).get("host"), getSystemDb),
);

/**
 * The session held to one workspace that this request brings, or null: only one made for the host
 * it's on and the workspace that host serves now. On a custom domain it's all that counts; elsewhere
 * it's one an identity provider started (ADR 0064). Read once per request.
 */
export const heldSession = cache(async (): Promise<HeldSession | null> => {
  const at = await currentPlace();
  if (!at) return null;
  const token = (await cookies()).get(workspaceSessionCookieName())?.value;
  if (!token) return null;
  const held = await getSystemDb().workspaceSessions.active(token, at);
  // A host that no longer offers identity providers has turned off every sign-in through one.
  return held?.providerId && !ssoOn() ? null : held;
});

/** Where someone signed out on a custom domain goes to sign in, and then back to `next` on it. */
export function leaveCustomHost(at: CustomHost, next: string): string {
  return leaveUrl(process.env.BACKCAST_BASE_URL ?? "", at.host, next);
}

/**
 * Signs out of a session held to one workspace: ends the one the cookie names and the sign-in it came
 * from, and clears the cookie. Returns whose it was, or null.
 */
export async function endHeldSession(): Promise<{ userId: string } | null> {
  const jar = await cookies();
  const name = workspaceSessionCookieName();
  const token = jar.get(name)?.value;
  if (!token) return null;
  // Only a session of this host: a cookie from elsewhere, planted here, signs nobody out.
  const held = await heldSession();
  const ended = held ? await getSystemDb().workspaceSessions.end(token) : null;
  jar.delete({ name, path: "/", secure: name.startsWith("__Host-") });
  return ended;
}

/** Drops this browser's session held to one workspace, leaving it to run out: someone else signed in. */
export function forgetHeldSession(jar: Awaited<ReturnType<typeof cookies>>): void {
  const name = workspaceSessionCookieName();
  if (jar.has(name)) jar.delete({ name, path: "/", secure: name.startsWith("__Host-") });
}

/** Said to someone signed in to one workspace when they ask for something outside it. */
export const HELD_REFUSAL =
  "You're signed in to this workspace only. Sign in to Backcast itself to do that.";
