// The messages the web app sends. The settings and the sender are in `@backcast/core/email`,
// which the worker shares. No I/O here.
import { clipName, escapeHtml, type EmailMessage } from "@backcast/core/email";
import { WAY_NAMES } from "./way-names.ts";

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

/** A plain email with one button, in the layout the others here use. */
function buttonEmail(input: {
  to: string;
  subject: string;
  /** What happened, before the button. */
  before: string;
  button: string;
  link: string;
  /** What to know, after it. */
  after: string;
}): EmailMessage {
  const { to, subject, before, button, link, after } = input;
  const text = [before, "", `${button}: ${link}`, "", after].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1b2a24">
<p>${escapeHtml(before)}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1f4d3f;color:#ffffff;text-decoration:none;font-weight:600">${escapeHtml(button)}</a></p>
<p style="font-size:13px;color:#55635d">Or paste this link into your browser:<br>${escapeHtml(link)}</p>
<p style="font-size:13px;color:#55635d">${escapeHtml(after)}</p>
</body></html>`;
  return { to, subject, text, html };
}

/** The email with a link that sets a new password (ADR 0065). */
export function passwordResetEmail(input: {
  to: string;
  link: string;
  minutes: number;
}): EmailMessage {
  return buttonEmail({
    to: input.to,
    subject: "Set a new Backcast password",
    before:
      "Someone, hopefully you, asked for a new password for the Backcast account at this address.",
    button: "Set a new password",
    link: input.link,
    after: `The link works once, for ${input.minutes} minutes. If you didn't ask for it, ignore this email: nothing has changed. Don't pass the link on, since whoever has it can get into your account.`,
  });
}

/**
 * The email with a link that proves whose an address is, for a Microsoft (or Google) sign-in that
 * hasn't been vouched for (ADR 0065). Anyone can start one for any address, so it says plainly that
 * nothing happens without them.
 */
export function heldLinkEmail(input: {
  to: string;
  link: string;
  minutes: number;
  provider: "google" | "microsoft";
}): EmailMessage {
  const name = WAY_NAMES[input.provider];
  return buttonEmail({
    to: input.to,
    subject: "Is it you signing in to Backcast?",
    before: `Someone, hopefully you, is signing in to Backcast with a ${name} account that gives this email address.`,
    button: "Yes, it's me",
    link: input.link,
    after: `Open the link in the browser you're signing in with: it works only there, once, for ${input.minutes} minutes. If it isn't you, ignore this email. Nothing happens without you.`,
  });
}

/** A change to how someone signs in, as the email about it says it. */
export interface SignInChange {
  type: "way_added" | "way_removed" | "password_changed" | "password_reset" | "taken_over";
  way: "password" | "google" | "microsoft";
  /** Ways in that went with the old password. */
  removed?: readonly ("google" | "microsoft")[];
  /** What a takeover ended. */
  revoked?: { apiKeys: number; shareLinks: number; invitations: number };
}

const CHANGED: Record<SignInChange["type"], (way: string) => string> = {
  way_added: (way) => `You can now sign in to Backcast with ${way}.`,
  way_removed: (way) => `You can no longer sign in to Backcast with ${way}.`,
  password_changed: () =>
    "Your Backcast password was changed, and you were signed out everywhere else.",
  password_reset: () => "Your Backcast password was changed, and you were signed out everywhere.",
  taken_over: (way) =>
    `You signed in to Backcast with ${way} and took over the account at this address. Its old password stopped working, and everyone using it was signed out.`,
};

const LIST = new Intl.ListFormat("en-US");
const count = (n: number, one: string, many: string) =>
  n === 0 ? [] : [`${n} ${n === 1 ? one : many}`];

/** What a takeover ended, as a sentence, or null for nothing: what the server did, not a promise. */
export function endedSentence(revoked: SignInChange["revoked"]): string | null {
  if (!revoked) return null;
  const ended = [
    ...count(revoked.apiKeys, "API key", "API keys"),
    ...count(revoked.shareLinks, "share link", "share links"),
    ...count(revoked.invitations, "invitation", "invitations"),
  ];
  return ended.length > 0 ? `${LIST.format(ended)} it had made stopped working.` : null;
}

/** What a new password took with it, as a sentence, or null for nothing. */
export function removedSentence(removed: SignInChange["removed"] = []): string | null {
  if (removed.length === 0) return null;
  const names = LIST.format(removed.map((way) => WAY_NAMES[way]));
  return `Signing in with ${names} was removed, because ${names} never confirmed that this email address is yours. You can add it again.`;
}

/** Tells an account's owner how they sign in has changed (ADR 0065). */
export function signInChangedEmail(input: {
  to: string;
  change: SignInChange;
  /** The page that asks for a reset, which is the way back if it wasn't them. */
  resetLink: string;
}): EmailMessage {
  const { type, way, removed, revoked } = input.change;
  const what = [CHANGED[type](WAY_NAMES[way]), removedSentence(removed), endedSentence(revoked)];
  return buttonEmail({
    to: input.to,
    subject: "How you sign in to Backcast changed",
    before: what.filter(Boolean).join(" "),
    button: "It wasn't me",
    link: input.resetLink,
    after:
      "If it was you, there's nothing to do. If it wasn't, set a new password, which signs everyone else out, then check the API keys, share links and people in your workspaces.",
  });
}
