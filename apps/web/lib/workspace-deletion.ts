// Deleting a workspace (ADR 0039): who may, how they confirm, and what a locked workspace says.
// The schedule itself is in @backcast/db (scheduleWorkspaceDeletion); the worker purges it.
import "server-only";
import type { MembershipRole } from "@backcast/db";
import { headers } from "next/headers";
import { getAuth } from "./auth.ts";
import { currentOperateAs } from "./operate-as.ts";
import { deletionDate } from "./workspace-deletion-copy.ts";

export { deletionDate } from "./workspace-deletion-copy.ts";

/** An owner must have signed in this recently to delete a workspace. */
export const FRESH_SIGN_IN_MS = 15 * 60_000;

/** Only owners delete a workspace, or cancel its deletion. */
export const canDeleteWorkspace = (role: MembershipRole): boolean => role === "owner";

/** What every refused change, and the locked page, says. */
export function deletionLockMessage(deleteAfter: Date): string {
  return `This workspace is scheduled for deletion on ${deletionDate(deleteAfter)}, so nothing in it can change. An owner can cancel the deletion until then.`;
}

/**
 * Whether the person signed in, with their own session, within FRESH_SIGN_IN_MS. Never in a
 * session as a member (ADR 0030).
 */
export async function signedInRecently(now: number = Date.now()): Promise<boolean> {
  if (await currentOperateAs()) return false;
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return false;
  if ((session.session as { impersonatedBy?: unknown }).impersonatedBy) return false;
  const started = new Date(session.session.createdAt).getTime();
  return Number.isFinite(started) && now - started <= FRESH_SIGN_IN_MS;
}
