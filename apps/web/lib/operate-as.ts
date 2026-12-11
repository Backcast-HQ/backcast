// Operate as (ADR 0030): a time-limited session as a member, which only a plugin can start. This is
// the one place the web app reads the session's cookie; currentUser, myWorkspaces, workspaceAction
// and readOnly ask here, so the member's identity, the one workspace and the refusals all follow
// from the same lookup.
import "server-only";
import type { ActiveOperateAs } from "@backcast/db";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { getSystemDb } from "./db.ts";
import { operateAsCookieName } from "./operate-as-cookie.ts";
import { announceEnd, lookupOperateAs } from "./operate-as-service.ts";

export type { ActiveOperateAs };
export { announceEnd };

/**
 * The session this request runs as, or null. The cookie must name a session that was opened,
 * hasn't ended and hasn't expired (in the database's clock); with workspace subdomains, the
 * request must also be on that session's workspace's host. Read once per request.
 */
export const currentOperateAs = cache(async (): Promise<ActiveOperateAs | null> => {
  const token = (await cookies()).get(operateAsCookieName())?.value;
  if (!token) return null;
  return lookupOperateAs(getSystemDb(), token, (await headers()).get("host"));
});

/**
 * Whether the request brought a session's cookie that no longer names an open session here: it
 * ended, expired, or is for another workspace's host. Such a request never runs as whoever else
 * the browser is signed in as; currentUser sends it to OPERATE_AS_CLEAR_PATH instead.
 */
export async function staleOperateAs(): Promise<boolean> {
  if (!(await cookies()).has(operateAsCookieName())) return false;
  return (await currentOperateAs()) === null;
}

/**
 * Whether this request runs in an operate-as session: staff seeing what a member sees. Anything
 * that records the member's own activity skips it, since it isn't theirs.
 */
export async function isOperateAs(): Promise<boolean> {
  return (await currentOperateAs()) !== null;
}

/** How an action declares itself to a session (see workspaceAction's `operateAs` option). */
export type OperateAsUse = "read" | "write";

/** The member's name as the banner and refusals show it. */
export function memberLabel(session: ActiveOperateAs): string {
  return session.user.name ?? session.user.email;
}

/**
 * Why a session may not run something declared as `use`, or null when it may. Reads always may;
 * a change only in a session started with `write`, and only one declared `write`. Undeclared, it's
 * refused in every session.
 */
export function operateAsRefusal(
  session: ActiveOperateAs,
  use: OperateAsUse | undefined,
): string | null {
  if (use === "read") return null;
  if (use === "write" && session.write) return null;
  const member = memberLabel(session);
  return session.write
    ? `That isn't allowed while viewing as ${member}.`
    : `You're viewing as ${member} in read-only mode, so changes are off.`;
}

/** Refuses outright in a session: for actions that are never a session's to take. */
export async function refusedInOperateAs(): Promise<string | null> {
  const session = await currentOperateAs();
  return session ? operateAsRefusal(session, undefined) : null;
}

/**
 * Ends the session this request's cookie names, if any, and clears the cookie. Returns whether
 * there was a cookie. For End session, signing out, and opening a new link.
 */
export async function endCurrentOperateAs(): Promise<boolean> {
  const jar = await cookies();
  const name = operateAsCookieName();
  const token = jar.get(name)?.value;
  if (!token) return false;
  const system = getSystemDb();
  const ended = await system.operateAs.endByToken(token, "ended");
  if (ended) await announceEnd(system, ended.sessionId);
  jar.delete({ name, path: "/", secure: name.startsWith("__Host-") });
  return true;
}
