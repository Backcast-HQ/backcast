// Telling an account's owner by email that how they sign in has changed (ADR 0065), where the install
// can send email. After the answer: a mail server that's down never fails the change itself.
import type { AccountChange } from "@backcast/auth";
import { appBaseUrl } from "@backcast/core/email";
import { createLogger } from "@backcast/core";
import { emailSettings, signInChangedEmail } from "./email-settings.ts";
import { later } from "./later.ts";

/** The page that asks for a new password, which is the way back if it wasn't them. */
export const FORGOT_PASSWORD_PATH = "/forgot-password";

const log = createLogger({ fields: { service: "web", task: "sign-in-changed" } });

/** For createAuth's onAccountChange: returns at once and never throws. */
export function tellOwner({ user, headers: _, ...change }: AccountChange): void {
  later(
    async () => {
      const base = appBaseUrl(process.env);
      if (!emailSettings(process.env) || !base) return;
      const { sendEmail } = await import("./email.ts");
      await sendEmail(
        signInChangedEmail({
          to: user.email,
          change,
          resetLink: `${base}${FORGOT_PASSWORD_PATH}`,
        }),
      );
    },
    // The error's class only: the SMTP URL carries a password.
    (error) =>
      log.warn("sign-in change not emailed", {
        error: error instanceof Error ? error.name : "unknown",
      }),
  );
}
