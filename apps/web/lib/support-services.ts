// The `support` core service (CoreServices.support): emails the app sends, sent again by a host's
// staff. Offered only to plugins, through their start: no page, route or action reaches it, so
// nothing a customer sends can. It runs with no signed-in session, and goes through the same
// senders and hourly limits as the app's own emails. No server-only import: instrumentation.ts
// builds it at startup, outside any request.
import {
  invitationsSince,
  INVITATION_DAYS,
  openInvitation,
  reissueInvitation,
  setInvitationEmailed,
} from "@backcast/db";
import type { SupportOutcome } from "@backcast/plugin-api";
import { createLogger } from "@backcast/core";
// The sender itself, not lib/email.ts: that entry is server-only, and this runs outside requests.
import { canSendEmail, sendEmail } from "@backcast/core/email";
import { deliverVerification, emailVerificationRequired, verificationLinkFor } from "./auth.ts";
import { confirmedUrl } from "./auth-messages.ts";
import { getDb, getSystemDb } from "./db.ts";
import { invitationEmail, sentNothing } from "./email-settings.ts";
import { INVITATION_EMAIL_CAP } from "./invitation-emails.ts";
import { invitationLink } from "./members.ts";
import { workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";

const log = createLogger({ fields: { service: "web", task: "support" } });

/** Counts nobody's own sends: a staff resend has no member behind it. */
const NO_MEMBER = "00000000-0000-0000-0000-000000000000";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mails a fresh link to confirm an account's address, as signing in would. */
export async function resendVerification(userId: string): Promise<SupportOutcome> {
  if (!emailVerificationRequired()) return "off";
  if (!UUID.test(userId)) return "not_needed";
  // Lands on sign-in, which says the address is confirmed, as sign-in's own link does.
  const link = await verificationLinkFor(userId, confirmedUrl("/"));
  if (!link) return "not_needed";
  return deliverVerification({ to: link.email, url: link.url });
}

/**
 * Mails an open invitation again, as inviting would, with a new link. Under the install's
 * invitation lock, the workspace's and the install's hourly caps are checked first: past either,
 * nothing changes. A send that surely didn't go gives its slot back, as inviting does.
 */
export async function resendInvitation(
  workspaceId: string,
  invitationId: string,
): Promise<SupportOutcome> {
  if (!canSendEmail()) return "off";
  if (!UUID.test(workspaceId) || !UUID.test(invitationId)) return "not_needed";
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const result = await getDb().tenant.withWorkspace(workspaceId, async (tx) => {
    const invitation = await openInvitation(tx, invitationId);
    if (!invitation) return { outcome: "not_needed" as const };
    // Takes the install's invitation lock, so the counts can't be raced past. No member sends
    // it, so there's no per-person cap to count.
    const inWorkspace = await invitationsSince(tx, hourAgo);
    const { all } = await getSystemDb().invitationsSince(hourAgo, NO_MEMBER);
    if (inWorkspace >= INVITATION_EMAIL_CAP.workspace || all >= INVITATION_EMAIL_CAP.install) {
      return { outcome: "limited" as const };
    }
    const fresh = await reissueInvitation(tx, invitationId, now);
    if (!fresh) return { outcome: "not_needed" as const };
    return { outcome: "send" as const, invitation, token: fresh.token };
  });
  if (result.outcome !== "send") return result.outcome;
  const { invitation, token } = result;
  // On the workspace's own host with workspace subdomains, as inviting puts it.
  const config = workspaceDomain();
  const base = config
    ? workspaceOrigin(config, invitation.workspaceSlug)
    : (process.env.BACKCAST_BASE_URL ?? "");
  try {
    await sendEmail(
      invitationEmail({
        to: invitation.email,
        workspace: invitation.workspaceName,
        inviter: invitation.inviterName?.trim() || "Someone",
        role: invitation.role,
        link: invitationLink(base, token),
        days: INVITATION_DAYS,
      }),
    );
    return "sent";
  } catch (error) {
    // Only the error's class: an SMTP error can echo the message, which holds the link.
    log.warn("invitation resend failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    if (sentNothing(error)) {
      await getDb()
        .tenant.withWorkspace(workspaceId, (tx) => setInvitationEmailed(tx, invitationId, null))
        .catch(() => {});
    }
    return "failed";
  }
}
