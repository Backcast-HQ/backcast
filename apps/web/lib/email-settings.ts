// The messages the web app sends. The settings and the sender are in `@backcast/core/email`,
// which the worker shares. No I/O here.
import { clipName, escapeHtml, type EmailMessage } from "@backcast/core/email";

export {
  emailSettings,
  sentNothing,
  type EmailMessage,
  type EmailSettings,
} from "@backcast/core/email";

/** The email that carries an invitation's link. Names come from people, so the HTML escapes them. */
export function invitationEmail(input: {
  to: string;
  workspace: string;
  inviter: string;
  role: "admin" | "member";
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
  const role = input.role === "admin" ? "an admin" : "a member";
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
