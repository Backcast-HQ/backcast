"use server";

import type { SignInWay, WayRefusal } from "@backcast/auth";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "../../../lib/action-result.ts";
import { getAuth, waysToSignIn } from "../../../lib/auth.ts";
import { PASSWORD_PROBLEMS, signInUrl } from "../../../lib/auth-messages.ts";
import { removedSentence } from "../../../lib/email-settings.ts";
import { requireUser, type SignedInUser } from "../../../lib/session.ts";
import { beginAttempt, type SignInAttempt } from "../../../lib/sign-in-attempt.ts";
import { WAY_NAMES } from "../../../lib/way-names.ts";
import {
  currentCustomHost,
  HELD_REFUSAL,
  leaveCustomHost,
} from "../../../lib/workspace-session.ts";
import { sharedUrl } from "../../../lib/workspace-hosts.ts";

export type WayState = ActionResult;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Why each change was refused, in words for the person. A password's own problems name its field. */
const REFUSED: Record<Exclude<WayRefusal, "signed_out">, ActionResult> = {
  not_recent: {
    error:
      "It's been a while since you signed in. Reload the page, sign in again, then change this.",
  },
  last_way: {
    error: "That's the only way you can sign in, so it can't be removed. Add another one first.",
  },
  only_unvouched: {
    error:
      "Microsoft never told us that this email address is yours, so it can't be your only way in. Add another one first.",
  },
  too_often: {
    error:
      "You've changed this several times in the last half hour, and there are links in your email that set a new password. Use the newest of those, or try again in half an hour.",
  },
  no_change: { error: "That's been changed since you opened this page. Reload it." },
  not_offered: { error: "This Backcast doesn't offer that way to sign in any more." },
  wrong_password: { error: "That's not your current password.", field: "current" },
  too_short: { error: PASSWORD_PROBLEMS.too_short, field: "password" },
  too_long: { error: PASSWORD_PROBLEMS.too_long, field: "password" },
};

/**
 * Whoever is asking, when these are theirs to change: signed in to Backcast itself, and in person. The
 * rest is checked where the change is made (packages/auth, ways.ts).
 */
async function owner(): Promise<SignedInUser | ActionResult> {
  const at = await currentCustomHost();
  if (at) redirect(leaveCustomHost(at, "/"));
  const user = await requireUser("/account");
  if (!user.own) return { error: "Only they can change how they sign in." };
  if (user.onlyWorkspace) return { error: HELD_REFUSAL };
  return user;
}

const isRefusal = (who: SignedInUser | ActionResult): who is ActionResult => !("id" in who);

/** Says a refusal, counting a wrong password as sign-in does. */
async function refusal(reason: WayRefusal, attempt: SignInAttempt | null): Promise<ActionResult> {
  if (reason === "signed_out") redirect(sharedUrl(signInUrl("/account")));
  if (reason === "wrong_password") {
    const counted = await attempt?.failed();
    if (counted) return { error: counted, field: "current" };
  }
  return REFUSED[reason];
}

/** Sets a first password, or changes the one there, which asks for it. */
export async function savePassword(_prev: WayState, form: FormData): Promise<WayState> {
  const user = await owner();
  if (isRefusal(user)) return user;
  const current = text(form.get("current")) || null;
  const attempt = await beginAttempt(user.email);
  if ("refused" in attempt) return { error: attempt.refused, field: "current" };
  const done = await waysToSignIn().setPassword(
    text(form.get("password")),
    current,
    await headers(),
  );
  if (!done.ok) return refusal(done.reason, attempt);
  await attempt.succeeded();
  revalidatePath("/account");
  if (!done.changed) return { done: "Password added. You can sign in with it from now on." };
  const changed = "Password changed, and you're signed out everywhere else.";
  return { done: [changed, removedSentence(done.removed)].filter(Boolean).join(" ") };
}

const Way = z.enum(["password", "google", "microsoft"]);

/** Takes a way to sign in away. The password's own removal asks for it. */
export async function removeWay(_prev: WayState, form: FormData): Promise<WayState> {
  const user = await owner();
  if (isRefusal(user)) return user;
  const way = Way.safeParse(form.get("way"));
  if (!way.success) return REFUSED.no_change;
  let attempt: SignInAttempt | null = null;
  if (way.data === "password") {
    const begun = await beginAttempt(user.email);
    if ("refused" in begun) return { error: begun.refused, field: "current" };
    attempt = begun;
  }
  const current = text(form.get("current")) || null;
  const done = await waysToSignIn().remove(way.data, current, await headers());
  if (!done.ok) return refusal(done.reason, attempt);
  await attempt?.succeeded();
  revalidatePath("/account");
  const name: Record<SignInWay, string> = { ...WAY_NAMES, password: "Your password" };
  const gone = `${name[way.data]} was removed, and you're signed out everywhere else.`;
  return { done: [gone, removedSentence(done.removed)].filter(Boolean).join(" ") };
}

/** Off to Google or Microsoft to add it, and back here, which says what came of it. */
export async function addWay(_prev: WayState, form: FormData): Promise<WayState> {
  const user = await owner();
  if (isRefusal(user)) return user;
  const way = Way.exclude(["password"]).safeParse(form.get("way"));
  if (!way.success) return REFUSED.not_offered;
  const back = {
    callbackURL: `/account?added=${way.data}`,
    errorCallbackURL: `/account?way=${way.data}`,
  };
  const asked = await waysToSignIn().add(way.data, back, await headers());
  if (!asked.ok) return refusal(asked.reason, null);
  redirect(asked.url);
}

/** Signs out and back in, returning here, so the sign-in is recent enough to change these. */
export async function signInAgain(): Promise<void> {
  if (isRefusal(await owner())) redirect("/account");
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch {
    // Already signed out, or the session broke: sign-in follows either way.
  }
  redirect(sharedUrl(signInUrl("/account")));
}
