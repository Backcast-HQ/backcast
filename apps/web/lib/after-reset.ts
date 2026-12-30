// Where someone was going when their organization's sign-in sent them to their own account first (ADR
// 0064) and they'd forgotten its password: kept in the browser while the emailed link is on its way
// (ADR 0065), so that after signing in they go to their organization's sign-in again.
import "server-only";
import { PASSWORD_RESET_MINUTES } from "@backcast/db";
import { cookies } from "next/headers";
import { isSsoStart } from "./handoff.ts";
import { secureCookie } from "./operate-as-cookie.ts";
import { sharedUrl } from "./workspace-hosts.ts";

const COOKIE = "backcast-after-reset";

/** Keeps `next` for after the new password, if it asks an organization's sign-in. Else forgets any. */
export async function keepForAfterReset(next: unknown): Promise<void> {
  const jar = await cookies();
  if (!isSsoStart(next)) {
    jar.delete(COOKIE);
    return;
  }
  jar.set(COOKIE, next, {
    path: "/",
    maxAge: PASSWORD_RESET_MINUTES * 60,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie(),
  });
}

/**
 * Sign-in once a new password is set, asking for the password and not for their organization's
 * sign-in, and going on to where they were. Forgets it.
 */
export async function signInAfterReset(): Promise<string> {
  const jar = await cookies();
  const next = jar.get(COOKIE)?.value;
  if (next) jar.delete(COOKIE);
  const query = new URLSearchParams({ reset: "1", password: "1" });
  if (isSsoStart(next)) query.set("next", next);
  return sharedUrl(`/sign-in?${query.toString()}`);
}
