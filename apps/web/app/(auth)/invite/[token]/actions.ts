"use server";

import type { AcceptOutcome } from "@backcast/db";
import { redirect } from "next/navigation";
import { getSystemDb } from "../../../../lib/db.ts";
import { refusedInOperateAs } from "../../../../lib/operate-as.ts";
import { requireUser } from "../../../../lib/session.ts";
import { workspaceUrl } from "../../../../lib/workspace-hosts.ts";

export interface AcceptState {
  error?: string;
}

const REASONS: Record<Extract<AcceptOutcome, { ok: false }>["reason"], string> = {
  invalid: "This invitation link isn't valid.",
  expired: "This invitation has expired. Ask for a new one.",
  accepted: "This invitation has already been used.",
  revoked: "This invitation was withdrawn. Ask for a new one.",
  wrong_email: "This invitation is for a different email address.",
};

/** Joins the workspace with the signed-in account, which must be the one invited. */
export async function acceptInvite(token: string, _prev: AcceptState): Promise<AcceptState> {
  const user = await requireUser(`/invite/${token}`);
  // A session as a member (ADR 0030) never joins them to a workspace.
  const operating = await refusedInOperateAs();
  if (operating) return { error: operating };
  const outcome = await getSystemDb().acceptInvitation(token, user);
  if (!outcome.ok) return { error: REASONS[outcome.reason] };
  redirect(workspaceUrl(outcome.workspaceSlug));
}
