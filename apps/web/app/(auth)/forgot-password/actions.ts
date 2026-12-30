"use server";

import type { ActionResult } from "../../../lib/action-result.ts";
import { keepForAfterReset } from "../../../lib/after-reset.ts";
import { EmailField } from "../../../lib/email-field.ts";
import { askForPasswordReset } from "../../../lib/password-reset.ts";
import { refuseElsewhere, requestClient, tooMany } from "../../../lib/sign-in-request.ts";

export interface ForgotState extends ActionResult {
  /** The address, once asked: the same whether or not it has an account. */
  asked?: string;
  /** What was typed, to keep after an error. */
  email?: string;
}

/** Asks for a link that sets a new password. Its answer never says whether there's an account. */
export async function forgotPassword(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  await refuseElsewhere();
  const typed = form.get("email");
  const email = typeof typed === "string" ? typed : "";
  const parsed = EmailField.safeParse(email);
  if (!parsed.success) return { error: "Enter a valid email address.", field: "email", email };
  const result = await askForPasswordReset(parsed.data, await requestClient());
  switch (result.answer) {
    case "asked":
      await keepForAfterReset(form.get("next"));
      return { asked: parsed.data };
    case "limited":
      return {
        error: `${tooMany(result.seconds)} If we've sent you an email already, its link may still work.`,
        email,
      };
    case "no_email":
      return { error: "This Backcast can't send email. Ask whoever runs it for a link.", email };
    case "unavailable":
      return { error: "We couldn't do that just now. Try again shortly.", email };
  }
}
