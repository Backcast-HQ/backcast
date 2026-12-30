"use server";

import type { HeldOutcome } from "@backcast/auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionResult } from "../../../../lib/action-result.ts";
import { heldSignIns } from "../../../../lib/auth.ts";
import { safeNext } from "../../../../lib/auth-messages.ts";
import { afterSignIn } from "../../../../lib/handoff.ts";
import { forgetHeld, heldToken, heldView, mailHeldLink } from "../../../../lib/held-sign-in.ts";
import { HELD_SIGN_IN_PATH } from "../../../../lib/held-sign-in-paths.ts";
import { beginAttempt } from "../../../../lib/sign-in-attempt.ts";
import { newsCookie, newsValue } from "../../../../lib/sign-in-news.ts";
import { refuseElsewhere, requestClient, tooMany } from "../../../../lib/sign-in-request.ts";
import { forgetHeldSession } from "../../../../lib/workspace-session.ts";

export interface HeldState extends ActionResult {
  /** Nothing's waiting any more: run out, used, or out of tries. */
  expired?: true;
  /** An email was asked for: the same whether or not there was anybody to mail. */
  mailed?: true;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Goes on, signed in, to where they were going, and has the page there say what happened. */
async function signedIn(done: Extract<HeldOutcome, { ok: true }>): Promise<never> {
  await forgetHeld();
  const next = safeNext(done.returnPath);
  // The account page, where one is added, says so itself. A new account has nothing to be told.
  if (!done.signedUp && !next.startsWith("/account")) {
    const { name, domain } = newsCookie();
    (await cookies()).set(name, newsValue(done.way, done.tookOver), {
      path: "/",
      maxAge: 60,
      sameSite: "lax",
      ...(domain ? { domain } : {}),
    });
  }
  redirect(await afterSignIn(next));
}

/** Goes on with the account's password: from then on both ways work. */
export async function heldWithPassword(_prev: HeldState, form: FormData): Promise<HeldState> {
  await refuseElsewhere();
  const view = await heldView();
  if (!view) return { expired: true };
  const password = text(form.get("password"));
  if (!password) return { error: "Enter the password.", field: "password" };
  const attempt = await beginAttempt(view.email);
  if ("refused" in attempt) return { error: attempt.refused, field: "password" };
  const done = await heldSignIns().withPassword(await heldToken(), password, await headers());
  if (done.ok) {
    await attempt.succeeded();
    return signedIn(done);
  }
  if (done.reason === "expired") return { expired: true };
  if (done.reason === "unconfirmed") {
    return {
      error: "Confirm that the email address is yours first: have a link sent to it, below.",
    };
  }
  const refused = await attempt.failed();
  if (refused) return { error: refused, field: "password" };
  // The last try is spent, and there's nothing left to try it on.
  if (!(await heldView())) return { expired: true };
  return {
    error: "That's not this account's password. After a few tries you'll have to start again.",
    field: "password",
  };
}

/** Goes on as the address's owner, with no password, keeping the keys and links they ticked. */
export async function heldAsOwner(_prev: HeldState, form: FormData): Promise<HeldState> {
  await refuseElsewhere();
  const keep = new Set(form.getAll("keep").map(text));
  const done = await heldSignIns().asOwner(await heldToken(), keep, await headers());
  if (done.ok) {
    // Someone else's sign-in to one workspace, in this browser (ADR 0064), isn't this person's.
    forgetHeldSession(await cookies());
    return signedIn(done);
  }
  if (done.reason === "no_sign_up") {
    return {
      error:
        "There's no account for this email address, and this Backcast lets people in by invitation. Ask whoever runs your workspace to invite it.",
    };
  }
  return { expired: true };
}

/** Mails a link that proves the address. Says the same whether or not it has an account. */
export async function mailLink(_prev: HeldState, _form: FormData): Promise<HeldState> {
  await refuseElsewhere();
  const asked = await mailHeldLink(await requestClient());
  if (!asked) return { expired: true };
  switch (asked.answer) {
    case "asked":
      return { mailed: true };
    case "limited":
      return {
        error: `${tooMany(asked.seconds)} If we've sent you an email already, its link may still work.`,
      };
    case "no_email":
      return { error: "This Backcast can't send email. Use the password instead." };
    case "unavailable":
      return { error: "We couldn't do that just now. Try again shortly." };
  }
}

/** Opens a mailed link, in the browser that asked for it, and goes back to the page, now proven. */
export async function followLink(_prev: HeldState, form: FormData): Promise<HeldState> {
  await refuseElsewhere();
  const followed = await heldSignIns().followLink(await heldToken(), text(form.get("token")));
  if (!followed) return { expired: true };
  redirect(HELD_SIGN_IN_PATH);
}
