// Outgoing email over SMTP, which every provider speaks (Mailgun, Amazon SES, Postmark, SendGrid,
// Resend, Microsoft 365, Gmail, your own server), so Backcast needs no code for any one of them.
// Set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM; without them Backcast sends nothing and the UI
// says what to send by hand.
import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { emailSettings, type EmailMessage } from "./email-settings.ts";

let transport: { url: string; mailer: Transporter } | undefined;

/** Whether this install can send email. */
export function canSendEmail(): boolean {
  return emailSettings(process.env) !== null;
}

/**
 * Sends one message. Throws when sending fails; the error never carries the SMTP password (the
 * URL isn't in nodemailer's messages, and callers log only the error's class).
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const settings = emailSettings(process.env);
  if (!settings) throw new Error("email isn't set up (BACKCAST_SMTP_URL)");
  if (transport?.url !== settings.url) {
    transport = { url: settings.url, mailer: nodemailer.createTransport(settings.url) };
  }
  await transport.mailer.sendMail({ from: settings.from, ...message });
}
