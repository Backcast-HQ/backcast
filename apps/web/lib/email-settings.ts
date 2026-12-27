// The messages the web app sends. The settings and the sender are in `@backcast/core/email`,
// which the worker shares. No I/O here.
import { clipName, escapeHtml, type EmailMessage } from "@backcast/core/email";

export {
  emailSettings,
  sentNothing,
  type EmailMessage,
  type EmailSettings,
} from "@backcast/core/email";

/**
 * The email that confirms a new account's address (BACKCAST_EMAIL_VERIFICATION). It names no
 * workspace: anyone can start a sign-up for any address, so it says plainly what to do if it
 * wasn't them, and its only link is the confirmation.
 */
export function verificationEmail(input: {
  to: string;
  link: string;
  hours: number;
}): EmailMessage {
  const subject = "Confirm your email address for Backcast";
  const text = [
    "Someone, hopefully you, created a Backcast account with this email address.",
    "",
    `Confirm it to finish: ${input.link}`,
    "",
    `The link works for ${input.hours} hours. If you didn't create an account, ignore this email and don't follow the link: the account can't be used without it.`,
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1b2a24">
<p>Someone, hopefully you, created a Backcast account with this email address.</p>
<p><a href="${escapeHtml(input.link)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1f4d3f;color:#ffffff;text-decoration:none;font-weight:600">Confirm your email address</a></p>
<p style="font-size:13px;color:#55635d">Or paste this link into your browser:<br>${escapeHtml(input.link)}</p>
<p style="font-size:13px;color:#55635d">The link works for ${input.hours} hours. If you didn't create an account, ignore this email and don't follow the link: the account can't be used without it.</p>
</body></html>`;
  return { to: input.to, subject, text, html };
}

/** The email that carries an invitation's link. Names come from people, so the HTML escapes them. */
export function invitationEmail(input: {
  to: string;
  workspace: string;
  inviter: string;
  role: "admin" | "member" | "client";
  link: string;
  days: number;
}): EmailMessage {
  // Names come from people: kept to one short line, so they can't carry a message of their own.
  // A name that was nothing but an address is left empty: say who in plain words instead.
  input = {
    ...input,
    workspace: clipName(input.workspace) || "a workspace",
    inviter: clipName(input.inviter) || "Someone",
  };
  const role = { admin: "an admin", member: "a member", client: "a client" }[input.role];
  const subject = `${input.inviter} invited you to ${input.workspace} on Backcast`;
  const text = [
    `${input.inviter} invited you to join ${input.workspace} on Backcast as ${role}.`,
    "",
    `Accept the invitation: ${input.link}`,
    "",
    `The link works once, for ${input.days} days, and only for this email address. If you weren't expecting it, ignore this email.`,
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1b2a24">
<p>${escapeHtml(input.inviter)} invited you to join <strong>${escapeHtml(input.workspace)}</strong> on Backcast as ${role}.</p>
<p><a href="${escapeHtml(input.link)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1f4d3f;color:#ffffff;text-decoration:none;font-weight:600">Accept the invitation</a></p>
<p style="font-size:13px;color:#55635d">Or paste this link into your browser:<br>${escapeHtml(input.link)}</p>
<p style="font-size:13px;color:#55635d">The link works once, for ${input.days} days, and only for this email address. If you weren't expecting it, ignore this email.</p>
</body></html>`;
  return { to: input.to, subject, text, html };
}
