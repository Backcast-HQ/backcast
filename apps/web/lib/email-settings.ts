// Email settings from the environment, and the messages Backcast sends. No I/O here.

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSettings {
  /** smtp://user:pass@host:587 (STARTTLS) or smtps://user:pass@host:465 (TLS). */
  url: string;
  /** The sender, e.g. "Backcast <reports@example.com>". */
  from: string;
}

/** The SMTP settings, or null when email isn't set up. A malformed value throws, naming the variable. */
export function emailSettings(env: Record<string, string | undefined>): EmailSettings | null {
  const url = env.BACKCAST_SMTP_URL?.trim();
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("BACKCAST_SMTP_URL isn't a URL: use smtp://user:password@host:587");
  }
  if (parsed.protocol !== "smtp:" && parsed.protocol !== "smtps:") {
    throw new Error("BACKCAST_SMTP_URL must start with smtp:// or smtps://");
  }
  const from = env.BACKCAST_EMAIL_FROM?.trim();
  if (!from) throw new Error("BACKCAST_EMAIL_FROM must be set with BACKCAST_SMTP_URL");
  // Emailed links must open from someone else's inbox: an absolute address, not a path.
  let base: URL | undefined;
  try {
    base = new URL(env.BACKCAST_BASE_URL ?? "");
  } catch {
    base = undefined;
  }
  if (!base || (base.protocol !== "https:" && base.protocol !== "http:")) {
    throw new Error("BACKCAST_BASE_URL must be the app's full address (https://…) to send email");
  }
  return { url, from };
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** The email that carries an invitation's link. Names come from people, so the HTML escapes them. */
/** Any dot a mail client might read as one in an address. */
const DOT = "[.\u3002\uFF0E\uFF61]";
const HOSTLIKE = new RegExp(`${DOT}[\\p{L}\\p{N}]*\\p{L}`, "u");
/** A dotted address of numbers: 192.0.2.10, which mail clients link too. */
const IPV4 = /\d+\.\d+\.\d+\.\d+/;
const CUT = new RegExp(`[:/@\\\\]|${DOT}`, "u");

/**
 * A name from a person, made safe to mail: one line of at most `max` characters, and any word in
 * it that could be a web address (a dot followed by a letter, in any script) cut before its first
 * dot, colon, slash or at sign: "evil.example/login" becomes "evil", ".evil.com" goes. So a name
 * can't put a link in front of someone from the install's own address. "Acme 2.0" stays.
 */
function clip(value: string, max = 60): string {
  const line = value
    // Invisible characters (zero-width spaces, soft hyphens) could hide a dot from the checks.
    .replace(/\p{Cf}/gu, "")
    .split(/\s+/)
    .map((word) => {
      // A scheme goes first, so "https://evil.example" leaves "evil", not "https".
      const bare = word.replace(/^[^:]*:\/\//, "");
      return bare !== word || HOSTLIKE.test(word) || IPV4.test(word)
        ? (bare.split(CUT)[0] ?? "")
        : word;
    })
    .filter((word) => word !== "")
    .join(" ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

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
    workspace: clip(input.workspace) || "a workspace",
    inviter: clip(input.inviter) || "Someone",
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
<p>${escape(input.inviter)} invited you to join <strong>${escape(input.workspace)}</strong> on Backcast as ${role}.</p>
<p><a href="${escape(input.link)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1f4d3f;color:#ffffff;text-decoration:none;font-weight:600">Accept the invitation</a></p>
<p style="font-size:13px;color:#55635d">Or paste this link into your browser:<br>${escape(input.link)}</p>
<p style="font-size:13px;color:#55635d">The link works once, for ${input.days} days, and only for this email address. If you weren't expecting it, ignore this email.</p>
</body></html>`;
  return { to: input.to, subject, text, html };
}

/**
 * Whether a failed send surely sent nothing: nodemailer names the SMTP step that failed, and every
 * step before DATA (connecting, greeting, TLS, login, sender, recipients) hands over no message.
 * A failure during or after DATA, or one it can't place, may have been delivered.
 */
export function sentNothing(error: unknown): boolean {
  const { code, command } = (error ?? {}) as { code?: unknown; command?: unknown };
  if (typeof command === "string") {
    return /^(CONN|EHLO|HELO|LHLO|STARTTLS|AUTH\b|MAIL FROM|RCPT TO)/i.test(command);
  }
  return (
    typeof code === "string" && ["EAUTH", "EDNS", "ETLS", "EENVELOPE", "ECONFIG"].includes(code)
  );
}
