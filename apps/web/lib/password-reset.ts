// Asking for a link that sets a new password (ADR 0065). The answer goes out before anyone looks the
// address up, so nothing about it (its words, its time, its limits) says whether there's an account.
import { createLogger } from "@backcast/core";
import { PASSWORD_RESET_MINUTES, passwordResetUrl } from "@backcast/db";
import { passwordResets } from "./auth.ts";
import { emailSettings, passwordResetEmail } from "./email-settings.ts";
import { later } from "./later.ts";
import { mailLimits } from "./mail-limits.ts";

const limits = mailLimits("reset");

const log = createLogger({ fields: { service: "web", task: "password-reset" } });
/** The error's class only: the SMTP URL carries a password, and the link is a credential. */
const failed = (what: string) => (error: unknown) =>
  log.warn(what, { error: error instanceof Error ? error.name : "unknown" });

export type MailRequest =
  /** If there's anyone to mail, an email is on its way. Never says whether there is. */
  | { answer: "asked" }
  /** Too many from this client, or for this address, account or not. */
  | { answer: "limited"; seconds: number }
  /** This install can't send email. */
  | { answer: "no_email" }
  /** The limits couldn't be counted, so nothing was sent. */
  | { answer: "unavailable" };

/**
 * Asks for a link for an address, already checked to be one and lowercase. `client` is the browser's
 * address, or null when no trusted proxy gives one.
 */
export async function askForPasswordReset(
  address: string,
  client: string | null,
): Promise<MailRequest> {
  if (!emailSettings(process.env)) return { answer: "no_email" };
  try {
    const seconds = await limits.ask(address, client);
    if (seconds > 0) return { answer: "limited", seconds };
  } catch (error) {
    failed("reset limit not counted")(error);
    return { answer: "unavailable" };
  }
  later(() => sendLink(address), failed("reset email failed"));
  return { answer: "asked" };
}

async function sendLink(address: string): Promise<void> {
  const resets = passwordResets();
  const made = await resets.request(address);
  if (!made) return;
  if (made === "enough") {
    log.warn("reset email skipped: the address has working links already");
    return;
  }
  try {
    if (!(await limits.mailed(address))) {
      log.warn("reset email skipped: hourly limit for the install");
      await resets.withdraw(made.token);
      return;
    }
    const { sendEmail } = await import("./email.ts");
    await sendEmail(
      passwordResetEmail({
        to: made.email,
        link: passwordResetUrl(process.env.BACKCAST_BASE_URL ?? "", made.token),
        minutes: PASSWORD_RESET_MINUTES,
      }),
    );
  } catch (error) {
    // It never went, so it isn't one of the few that count against the next.
    await resets.withdraw(made.token);
    throw error;
  }
}
