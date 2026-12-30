"use server";

import type { ConfirmView, ResetView } from "@backcast/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionResult } from "../../../lib/action-result.ts";
import { confirmations, getAuth, passwordResets } from "../../../lib/auth.ts";
import { PASSWORD_PROBLEMS, safeNext } from "../../../lib/auth-messages.ts";
import { afterSignIn } from "../../../lib/handoff.ts";
import { beginAttempt } from "../../../lib/sign-in-attempt.ts";
import { refuseElsewhere } from "../../../lib/sign-in-request.ts";
import { sharedUrl } from "../../../lib/workspace-hosts.ts";
import type { ResetState } from "../reset-password/actions.ts";

export interface ConfirmState extends ActionResult {
  /** The link stopped working while the page was open. */
  expired?: true;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** What a confirmation link is for, or null when it isn't good any more. Changes nothing. */
export async function openConfirmation(token: string): Promise<ConfirmView | null> {
  await refuseElsewhere();
  return confirmations().view(text(token));
}

/** Confirms the address with the account's password, and signs in with it. */
export async function confirmAddress(_prev: ConfirmState, form: FormData): Promise<ConfirmState> {
  await refuseElsewhere();
  const token = text(form.get("token"));
  const password = text(form.get("password"));
  const view = await confirmations().view(token);
  if (!view) return { expired: true };
  if (!password) return { error: "Enter the password.", field: "password" };
  const attempt = await beginAttempt(view.email);
  if ("refused" in attempt) return { error: attempt.refused, field: "password" };
  const done = await confirmations().withPassword(token, password);
  if (!done.ok) {
    if (done.reason === "expired") return { expired: true };
    const refused = await attempt.failed();
    return { error: refused ?? "That's not this account's password.", field: "password" };
  }
  // The password was typed here, so nobody is signed in to an account they don't have it for.
  await getAuth().api.signInEmail({
    body: { email: done.email, password },
    headers: await headers(),
  });
  await attempt.succeeded();
  redirect(await afterSignIn(safeNext(form.get("next"))));
}

/**
 * What setting a password of their own would end, for whoever didn't make the account. The link that
 * allows it stays here: the browser goes on holding only the one it was mailed.
 */
export async function openDisowned(token: string): Promise<ResetView | null> {
  await refuseElsewhere();
  const reset = await confirmations().asOwner(text(token));
  return reset ? passwordResets().view(reset) : null;
}

/** Sets their own password, which makes the account theirs and ends the one it was made with. */
export async function setOwnPassword(_prev: ResetState, form: FormData): Promise<ResetState> {
  await refuseElsewhere();
  const reset = await confirmations().asOwner(text(form.get("token")));
  if (!reset) return { expired: true };
  const keep = new Set(form.getAll("keep").map(text));
  const password = text(form.get("password"));
  const done = await passwordResets().reset(reset, password, keep, await headers());
  if (done.ok) redirect(sharedUrl("/sign-in?reset=1"));
  if (done.reason === "expired") return { expired: true };
  return { error: PASSWORD_PROBLEMS[done.reason], field: "password" };
}
