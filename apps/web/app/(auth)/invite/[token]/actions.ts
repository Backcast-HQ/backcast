"use server";

import type { AcceptOutcome, AuditContext } from "@backcast/db";
import { redirect } from "next/navigation";
import { auditLog } from "../../../../lib/audit.ts";
import { getSystemDb } from "../../../../lib/db.ts";
import { refusedInOperateAs } from "../../../../lib/operate-as.ts";
import { requireUser, type SignedInUser } from "../../../../lib/session.ts";
import { HELD_REFUSAL } from "../../../../lib/workspace-session.ts";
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

/** Their joining, for the workspace's audit log (ADR 0061), when a host keeps one. */
async function joining(token: string, user: SignedInUser): Promise<AuditContext | null> {
  const log = auditLog();
  if (!log.enabled) return null;
  const invitation = await getSystemDb().invitationByToken(token);
  if (invitation?.state !== "open") return null;
  return log.context(
    { id: invitation.workspaceId, slug: invitation.workspaceSlug },
    { kind: "user", userId: user.id, name: user.name, email: user.email },
  );
}

/** Joins the workspace with the signed-in account, which must be the one invited. */
export async function acceptInvite(token: string, _prev: AcceptState): Promise<AcceptState> {
  const user = await requireUser(`/invite/${token}`);
  // A sign-in held to one workspace (ADR 0063) joins no other: whoever runs its domain could
  // otherwise take up any invitation sent to this address.
  if (user.onlyWorkspace) return { error: HELD_REFUSAL };
  // A session as a member (ADR 0030) never joins them to a workspace.
  const operating = await refusedInOperateAs();
  if (operating) return { error: operating };
  const outcome = await getSystemDb().acceptInvitation(
    token,
    user,
    undefined,
    await joining(token, user),
  );
  if (!outcome.ok) return { error: REASONS[outcome.reason] };
  redirect(workspaceUrl(outcome.workspaceSlug));
}
