// The invitation email caps, shared by inviting someone and a host's staff resending an invitation.
// No I/O here.

/**
 * Invitation emails allowed in an hour: per workspace, per person across workspaces, and for the
 * whole install. Past any of them, invitations still work, with the link to send yourself, so no
 * one can use Backcast to send mail in bulk from the install's address.
 */
export const INVITATION_EMAIL_CAP = {
  workspace: 20,
  person: 30,
  // An install with many workspaces (a hosted one) raises it with BACKCAST_INVITE_EMAILS_PER_HOUR.
  get install() {
    const set = Number(process.env.BACKCAST_INVITE_EMAILS_PER_HOUR);
    return Number.isInteger(set) && set > 0 ? set : 100;
  },
};
