// The session held to one workspace that a request brings, on a custom domain (ADR 0063). This is
// the one place the web app reads its cookie; currentUser and myWorkspaces ask here, so who is
// signed in and the one workspace they can open follow from the same lookup.
import "server-only";
import type { HeldSession } from "@backcast/db";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { matchCustomHost, type CustomHost } from "./custom-host.ts";
import { getSystemDb } from "./db.ts";
import { leaveUrl } from "./handoff-paths.ts";
import { workspaceSessionCookieName } from "./workspace-session-cookie.ts";

export type { HeldSession };

/** The custom domain this request is on, or null. Read once per request. */
export const currentCustomHost = cache(async (): Promise<CustomHost | null> =>
  matchCustomHost((await headers()).get("host")),
);

/**
 * The session this request runs as, or null: only on a custom domain, and only one made for that
 * domain and the workspace it serves now. Read once per request.
 */
export const heldSession = cache(async (): Promise<HeldSession | null> => {
  const at = await currentCustomHost();
  if (!at) return null;
  const token = (await cookies()).get(workspaceSessionCookieName())?.value;
  if (!token) return null;
  return getSystemDb().workspaceSessions.active(token, at);
});

/** Where someone signed out on a custom domain goes to sign in, and then back to `next` on it. */
export function leaveCustomHost(at: CustomHost, next: string): string {
  return leaveUrl(process.env.BACKCAST_BASE_URL ?? "", at.host, next);
}

/**
 * Signs out on a custom domain: ends the session the cookie names and the sign-in it came from, on
 * the shared host, and clears the cookie. Returns whose it was, or null.
 */
export async function endHeldSession(): Promise<{ userId: string } | null> {
  const jar = await cookies();
  const name = workspaceSessionCookieName();
  const token = jar.get(name)?.value;
  if (!token) return null;
  // Only a session of this domain: a cookie from elsewhere, planted here, signs nobody out.
  const held = await heldSession();
  const ended = held ? await getSystemDb().workspaceSessions.end(token) : null;
  jar.delete({ name, path: "/", secure: name.startsWith("__Host-") });
  return ended;
}

/** Said to someone signed in to one workspace when they ask for something outside it. */
export const HELD_REFUSAL =
  "You're signed in to this workspace only. Sign in to Backcast itself to do that.";
