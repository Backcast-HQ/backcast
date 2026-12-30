// Whether password sign-up must confirm its address by email (BACKCAST_EMAIL_VERIFICATION). Off
// unless set to "on", so an install that doesn't set it signs up as it always has. No I/O here.
import { emailSettings } from "@backcast/core/email";

/** The page the link opens, which asks for the account's password (ADR 0065). */
export const CONFIRM_ADDRESS_PATH = "/confirm-address";

/** How long an emailed confirmation link works. Signing in after that sends a new one. */
export const VERIFICATION_LINK_HOURS = 24;

/** Verification emails one address may be sent in an hour, so sign-up can't be used to flood it. */
export const VERIFICATION_EMAILS_PER_ADDRESS_HOUR = 5;

/**
 * Verification emails the whole install may send in an hour: 200, or
 * BACKCAST_VERIFICATION_EMAILS_PER_HOUR for a hosted deployment that expects more sign-ups. Past
 * it, sign-up still answers "check your email" and signing in later sends the link.
 */
export function verificationEmailsPerHour(env: Record<string, string | undefined>): number {
  const set = Number(env.BACKCAST_VERIFICATION_EMAILS_PER_HOUR);
  return Number.isInteger(set) && set > 0 ? set : 200;
}

/**
 * Reads the setting. Throws, naming the variable, when it's set to anything but "on" or "off", or
 * when it's "on" and email isn't set up: an install that asks for verification and can't send the
 * link would lock out every new account, so it refuses to start instead.
 */
export function emailVerificationOn(env: Record<string, string | undefined>): boolean {
  const value = env.BACKCAST_EMAIL_VERIFICATION?.trim().toLowerCase();
  if (!value || value === "off") return false;
  if (value !== "on") throw new Error('BACKCAST_EMAIL_VERIFICATION must be "on" or "off"');
  // Throws itself, naming the variable, when the settings are malformed.
  if (!emailSettings(env)) {
    throw new Error(
      "BACKCAST_EMAIL_VERIFICATION=on needs email: set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM",
    );
  }
  return true;
}
