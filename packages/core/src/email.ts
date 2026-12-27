// Outgoing email over SMTP, which every provider speaks (Mailgun, Amazon SES, Postmark, SendGrid,
// Resend, Microsoft 365, Gmail, your own server), so Backcast needs no code for any one of them.
// Set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM; without them Backcast sends nothing. Shared by the
// web app (invitations) and the worker (connection alerts), so it's its own entry point,
// `@backcast/core/email`, kept out of anything a browser bundle imports.
import nodemailer, { type Transporter } from "nodemailer";
import { createLogger } from "./log.ts";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Optional: alerts are plain text only. */
  html?: string;
  /** The name beside the sending address, in place of the install's. The address never changes. */
  fromName?: string;
  replyTo?: string;
  headers?: Readonly<Record<string, string>>;
  attachments?: readonly EmailAttachment[];
}

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
  /** Shown inside the message, by `cid:`, rather than offered as a file. */
  cid?: string;
}

/** A brand at the top of a notice (ADR 0059). */
export interface EmailBrand {
  name: string;
  /** Sent inside the message, so opening it asks nobody for anything. */
  logo?: { contentType: string; content: Buffer; background: string | null } | null;
  /** The button's colors, six-digit hex; Backcast's own without them. */
  button?: { background: string; text: string };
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
  if (!appBaseUrl(env)) {
    throw new Error("BACKCAST_BASE_URL must be the app's full address (https://…) to send email");
  }
  return { url, from };
}

/** The app's own address for links in email, without a trailing slash, or null if unusable. */
export function appBaseUrl(env: Record<string, string | undefined>): string | null {
  let base: URL;
  try {
    base = new URL(env.BACKCAST_BASE_URL ?? "");
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return null;
  return base.href.replace(/\/+$/, "");
}

/**
 * A workspace's own address for links in email, without a trailing slash, or null if the app's
 * isn't usable: `<base>/w/<slug>`, or `<scheme>//<slug>.<domain>[:port]` with workspace subdomains
 * (BACKCAST_WORKSPACE_DOMAIN, which the web app checks at startup).
 */
export function workspaceBaseUrl(
  env: Record<string, string | undefined>,
  slug: string,
): string | null {
  const base = appBaseUrl(env);
  if (!base) return null;
  const label = encodeURIComponent(slug);
  const domain = trimDots(env.BACKCAST_WORKSPACE_DOMAIN?.trim().toLowerCase() ?? "");
  if (!domain) return `${base}/w/${label}`;
  const shared = new URL(base);
  return `${shared.protocol}//${label}.${domain}${shared.port ? `:${shared.port}` : ""}`;
}

/** Drops leading and trailing dots, in one pass (a regex for it can backtrack on long input). */
function trimDots(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === ".") start++;
  while (end > start && value[end - 1] === ".") end--;
  return value.slice(start, end);
}

/** Escapes text for HTML. */
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** Any dot a mail client might read as one in an address. */
const DOT = "[.。．｡]";
const HOSTLIKE = new RegExp(`${DOT}[\\p{L}\\p{N}]*\\p{L}`, "u");
/** A dotted address of numbers: 192.0.2.10, which mail clients link too. */
const IPV4 = /\d+\.\d+\.\d+\.\d+/;
const CUT = new RegExp(`[:/@\\\\]|${DOT}`, "u");

/**
 * A name from a person or a platform, made safe to mail: one line of at most `max` characters,
 * and any word in it that could be a web address (a dot followed by a letter, in any script) cut
 * before its first dot, colon, slash or at sign: "evil.example/login" becomes "evil", ".evil.com"
 * goes. So a name can't put a link in front of someone from the install's own address. "Acme 2.0"
 * stays.
 */
export function clipName(value: string, max = 60): string {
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

const log = createLogger({ fields: { task: "email" } });

let transport: { url: string; mailer: Transporter } | undefined;
let warned = false;

/** The settings, or null when unset or wrong: a mistake is logged (once), and email stays off. */
function settings(): EmailSettings | null {
  try {
    return emailSettings(process.env);
  } catch (error) {
    if (!warned) {
      warned = true;
      // The message names the variable, never its value.
      log.error("email is off: fix its settings", {
        problem: error instanceof Error ? error.message : "unknown",
      });
    }
    return null;
  }
}

/**
 * Whether this install can send email. Settings that are set but wrong count as no email, so
 * whatever would send falls back (a link to copy, a log line) instead of failing.
 */
export function canSendEmail(): boolean {
  return settings() !== null;
}

/** Whether the SMTP server is on this machine, where there's no network to protect. */
function loopback(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** Short limits, so an unreachable server fails a request in seconds, not minutes. */
const TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

/**
 * Sends one message. Throws when sending fails; the error never carries the SMTP password (the
 * URL isn't in nodemailer's messages, and callers log only the error's class).
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const current = settings();
  if (!current) throw new Error("email isn't set up (BACKCAST_SMTP_URL)");
  if (transport?.url !== current.url) {
    transport = {
      url: current.url,
      mailer: nodemailer.createTransport({
        url: current.url,
        ...TIMEOUTS,
        // smtp:// must upgrade with STARTTLS before logging in, so a stripped offer fails instead
        // of sending the password in the clear. A relay on this machine may skip it.
        requireTLS: new URL(current.url).protocol === "smtp:" && !loopback(current.url),
      }),
    };
  }
  const { fromName, attachments, ...rest } = message;
  await transport.mailer.sendMail({
    from: fromName ? { name: fromName, address: senderAddress(current.from) } : current.from,
    ...rest,
    ...(attachments
      ? {
          attachments: attachments.map((a) => ({
            ...a,
            contentDisposition: a.cid ? ("inline" as const) : ("attachment" as const),
          })),
        }
      : {}),
  });
}

/** The address in BACKCAST_EMAIL_FROM: `reports@example.com` in "Backcast <reports@example.com>". */
export function senderAddress(from: string): string {
  return (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim();
}

const HEX = /^#[0-9a-f]{6}$/i;
const LOGO_CID = "brand-logo@backcast";

/**
 * A notice in the core's usual layout: plain-text paragraphs and, optionally, one button. For
 * email a plugin sends (CR-22); every part is escaped, so nothing in it can add markup.
 */
export function noticeEmail(input: {
  to: string;
  subject: string;
  paragraphs: readonly string[];
  button?: { label: string; href: string };
  /** A line under the message saying why it came, in smaller print. */
  footer: string;
  /** The brand it's sent for: its logo and name at the top, its accent on the button. */
  brand?: EmailBrand;
  /** The page behind the unsubscribe link after the footer. */
  unsubscribeUrl?: string;
}): EmailMessage {
  const { button, brand, unsubscribeUrl } = input;
  const hex = (value: string | null | undefined, own: string) =>
    value && HEX.test(value) ? value : own;
  const text = [
    ...input.paragraphs.flatMap((p) => [p, ""]),
    ...(button ? [`${button.label}: ${button.href}`, ""] : []),
    input.footer,
    ...(unsubscribeUrl ? [`Unsubscribe: ${unsubscribeUrl}`] : []),
  ].join("\n");
  const logo = brand?.logo;
  const header = brand
    ? `<p style="margin:0 0 20px;font-size:16px;font-weight:600">${
        logo
          ? `<img src="cid:${LOGO_CID}" alt="" height="40" style="height:40px;max-width:200px;padding:4px;border-radius:6px;background:${hex(logo.background, "#ffffff")};vertical-align:middle;margin-right:10px">`
          : ""
      }${escapeHtml(brand.name)}</p>\n`
    : "";
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1b2a24">
${header}${input.paragraphs.map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("\n")}${
    button
      ? `
<p><a href="${escapeHtml(button.href)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:${hex(brand?.button?.background, "#1f4d3f")};color:${hex(brand?.button?.text, "#ffffff")};text-decoration:none;font-weight:600">${escapeHtml(button.label)}</a></p>
<p style="font-size:13px;color:#55635d">Or paste this link into your browser:<br>${escapeHtml(button.href)}</p>`
      : ""
  }
<p style="font-size:13px;color:#55635d">${escapeHtml(input.footer)}${
    unsubscribeUrl
      ? ` <a href="${escapeHtml(unsubscribeUrl)}" style="color:#55635d">Unsubscribe</a>`
      : ""
  }</p>
</body></html>`;
  return {
    to: input.to,
    subject: input.subject,
    text,
    html,
    ...(logo
      ? {
          attachments: [
            {
              filename: `logo.${logo.contentType.split("/")[1] ?? "png"}`,
              contentType: logo.contentType,
              content: logo.content,
              cid: LOGO_CID,
            },
          ],
        }
      : {}),
  };
}
