// The `support` core service (CoreServices.support): emails the app sends, sent again by a host's
// staff. Offered only to plugins, through their start: no page, route or action reaches it, so
// nothing a customer sends can. It runs with no signed-in session, and goes through the same
// senders and hourly limits as the app's own emails. instrumentation.ts loads it on a plugin's
// first call, outside any request; Next builds that layer as server code.
import {
  invitationsSince,
  INVITATION_DAYS,
  openInvitation,
  reissueInvitation,
  setInvitationEmailed,
  type ScopedTx,
} from "@backcast/db";
import type { InvitationResend, SupportOutcome } from "@backcast/plugin-api";
import { createLogger } from "@backcast/core";
// The sender itself, not lib/email.ts: that entry is server-only, and this runs outside requests.
import { canSendEmail, sendEmail } from "@backcast/core/email";
import { deliverVerification, emailVerificationRequired, verificationLinkFor } from "./auth.ts";
import { confirmedUrl } from "./auth-messages.ts";
import { auditLog } from "./audit.ts";
import { getDb, getSystemDb } from "./db.ts";
import { invitationEmail, sentNothing } from "./email-settings.ts";
import { INVITATION_EMAIL_CAP } from "./invitation-emails.ts";
import { invitationLink } from "./members.ts";
import { customHosts } from "./custom-host.ts";
import { workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";

const log = createLogger({ fields: { service: "web", task: "support" } });

/** Counts nobody's own sends: a staff resend has no member behind it. */
const NO_MEMBER = "00000000-0000-0000-0000-000000000000";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs a support action so it always resolves to an outcome: anything it didn't expect (the
 * database, a setting) is logged by its class alone, never its message, and answers "failed".
 */
async function outcome(
  action: string,
  run: () => Promise<SupportOutcome>,
): Promise<SupportOutcome> {
  try {
    return await run();
  } catch (error) {
    log.warn(`${action} failed`, { error: error instanceof Error ? error.name : "unknown" });
    return "failed";
  }
}

/** Mails a fresh link to confirm an account's address, as signing in would. */
export function resendVerification(userId: string): Promise<SupportOutcome> {
  return outcome("verification resend", () => verificationResend(userId));
}

async function verificationResend(userId: string): Promise<SupportOutcome> {
  if (!emailVerificationRequired()) return "off";
  if (!UUID.test(userId)) return "not_needed";
  // Lands on sign-in, which says the address is confirmed, as sign-in's own link does.
  const link = await verificationLinkFor(userId, confirmedUrl("/"));
  if (!link) return "not_needed";
  return deliverVerification({ to: link.email, url: link.url });
}

/**
 * Mails an open invitation again, as inviting would: it's replaced by a new one, with a new link,
 * so each send counts toward the caps. Under the install's invitation lock, the workspace's and
 * the install's hourly caps are checked first: past either, nothing changes. A send that surely
 * didn't go gives its slot back, as inviting does; the old link has stopped working either way.
 */
export async function resendInvitation(
  workspaceId: string,
  invitationId: string,
): Promise<InvitationResend> {
  // Set once the invitation is replaced (committed), so even a failure after says which is open.
  let replaced: string | null = null;
  const answer = (o: SupportOutcome, id: string | null): InvitationResend => ({
    outcome: o,
    invitationId: id,
  });
  try {
    return await invitationResend(workspaceId, invitationId, (id) => (replaced = id), answer);
  } catch (error) {
    log.warn("invitation resend failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return answer("failed", replaced ?? invitationId);
  }
}

async function invitationResend(
  workspaceId: string,
  invitationId: string,
  onReplaced: (id: string) => void,
  answer: (o: SupportOutcome, id: string | null) => InvitationResend,
): Promise<InvitationResend> {
  if (!canSendEmail()) return answer("off", invitationId);
  if (!UUID.test(workspaceId) || !UUID.test(invitationId)) return answer("not_needed", null);
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 3_600_000);
  // Asked before the transaction, which takes the install's invitation lock.
  const audit = await auditLog().system(workspaceId);
  const resend = async (tx: ScopedTx) => {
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
    return { outcome: "send" as const, invitation, id: fresh.id, token: fresh.token };
  };
  const result = await getDb().tenant.withWorkspace(workspaceId, resend, { audit });
  if (result.outcome === "not_needed") return answer("not_needed", null);
  if (result.outcome === "limited") return answer("limited", invitationId);
  const { invitation, id, token } = result;
  onReplaced(id);
  // Where inviting puts it: the workspace's custom domain if it has one, or its own host with
  // workspace subdomains.
  const config = workspaceDomain();
  const base =
    (await customHosts()?.originFor(workspaceId)) ??
    (config
      ? workspaceOrigin(config, invitation.workspaceSlug)
      : (process.env.BACKCAST_BASE_URL ?? ""));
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
    return answer("sent", id);
  } catch (error) {
    // Only the error's class: an SMTP error can echo the message, which holds the link.
    log.warn("invitation email failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    if (sentNothing(error)) {
      await getDb()
        .tenant.withWorkspace(workspaceId, (tx) => setInvitationEmailed(tx, id, null))
        .catch(() => {});
    }
    return answer("failed", id);
  }
}
