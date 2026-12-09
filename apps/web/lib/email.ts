// Outgoing email over SMTP, which every provider speaks (Mailgun, Amazon SES, Postmark, SendGrid,
// Resend, Microsoft 365, Gmail, your own server), so Backcast needs no code for any one of them.
// Set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM; without them Backcast sends nothing and the UI
// says what to send by hand.
import "server-only";
import { createLogger } from "@backcast/core";
import nodemailer, { type Transporter } from "nodemailer";
import { emailSettings, type EmailMessage, type EmailSettings } from "./email-settings.ts";

const log = createLogger({ fields: { service: "web", task: "email" } });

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
 * Whether this install can send email. Settings that are set but wrong count as no email, so the
 * pages that send fall back to showing a link instead of failing.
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
  await transport.mailer.sendMail({ from: current.from, ...message });
}
