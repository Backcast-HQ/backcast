// The state cookie of a sign-in through an identity provider (ADR 0064), set on the shared host as
// the browser leaves and checked when it comes back (lib/handoff.ts).
import "server-only";
import { cookies } from "next/headers";
import { HANDOFF_STATE_SECONDS, handoffCookieName, handoffState } from "./handoff-paths.ts";
import { secureCookie } from "./operate-as-cookie.ts";

/** This browser's state, the one it holds already or a new one, in its cookie. */
export async function holdState(): Promise<string> {
  const jar = await cookies();
  const name = handoffCookieName();
  const state = handoffState(jar.get(name)?.value);
  jar.set(name, state, {
    path: "/",
    maxAge: HANDOFF_STATE_SECONDS,
    httpOnly: true,
    // Lax: the provider's own post brings nothing, and the page after it posts from this host.
    sameSite: "lax",
    secure: secureCookie(),
  });
  return state;
}
