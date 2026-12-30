"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  emailVerificationRequired,
  getAuth,
  signInProviders,
  signUpWithPassword,
} from "../../lib/auth.ts";
import {
  authErrorMessage,
  confirmedUrl,
  safeNext,
  SETUP_CODE_MISSING,
  SETUP_CODE_WRONG,
  signInFailed,
  signUpRefused,
} from "../../lib/auth-messages.ts";
import { noteSignIn } from "../../lib/audit-sign-ins.ts";
import { EmailField } from "../../lib/email-field.ts";
import { endCurrentOperateAs } from "../../lib/operate-as.ts";
import { beginAttempt, clientRefusal } from "../../lib/sign-in-attempt.ts";
import { refuseOnCustomHost } from "../../lib/sign-in-request.ts";
import { getSystemDb } from "../../lib/db.ts";
import { afterSignIn, handoffTarget } from "../../lib/handoff.ts";
import { holdState } from "../../lib/sso-state.ts";
import { askProvider, ssoProviderFor } from "../../lib/sso.ts";
import { currentCustomHost, endHeldSession, leaveCustomHost } from "../../lib/workspace-session.ts";
import { sessionCookiePrefix, sharedUrl, workspaceDomain } from "../../lib/workspace-hosts.ts";

export type AuthField = "name" | "email" | "password" | "setupCode";

export interface AuthFormState {
  error?: string;
  /** The field the error is about, if one is. */
  field?: AuthField;
  /** Echoed back so a failed attempt doesn't clear what was typed (never the password). */
  email?: string;
  name?: string;
  /**
   * Sign-up made the account and mailed a confirmation link to this address
   * (BACKCAST_EMAIL_VERIFICATION). Also said when someone the sign-up rule let in (with an
   * invitation's link) signs up with an address that already has an account. Anyone the rule
   * refuses is told so, the same whether the address has an account or not.
   */
  checkEmail?: string;
  /** The address signs in with a password, not an identity provider (ADR 0064): ask for it. */
  password?: boolean;
}

const SignIn = z.object({ email: EmailField, password: z.string().min(1).max(128) });
const SignUp = z.object({
  name: z.string().trim().min(1).max(200),
  email: EmailField,
  password: z.string().min(12).max(128),
});

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function signIn(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  // Passwords and full sign-ins stay off domains we don't run (ADR 0063).
  await refuseOnCustomHost();
  const email = text(form, "email");
  const parsed = SignIn.safeParse({ email, password: text(form, "password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };
  // The limiter's keys and the device cookie are made from the email alone, parsed on its own so
  // nothing derived from the password ever reaches them.
  const address = EmailField.parse(email);
  const attempt = await beginAttempt(address);
  if ("refused" in attempt) return { error: attempt.refused, email };
  const next = safeNext(form.get("next"));
  try {
    // With verification on, an unconfirmed account's sign-in mails a fresh link, which lands back
    // here on its way to `next`. Unused otherwise: this action does its own redirect.
    const body = emailVerificationRequired()
      ? { ...parsed.data, callbackURL: confirmedUrl(next) }
      : parsed.data;
    await getAuth().api.signInEmail({ body, headers: await headers() });
  } catch (error) {
    const refused = await attempt.failed(signInFailed(error));
    if (refused) return { error: refused, email };
    return { error: authErrorMessage(error, "sign-in"), email };
  }
  await attempt.succeeded();
  redirect(await afterSignIn(next));
}

/**
 * The first step where a host offers identity providers (ADR 0064): an address, and on to its
 * domain's provider or the password. The answer is by the domain alone, so it says nothing about
 * whether the address has an account.
 */
export async function continueWithEmail(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  await refuseOnCustomHost();
  const typed = text(form, "email");
  const parsed = EmailField.safeParse(typed);
  if (!parsed.success)
    return { error: "Enter a valid email address.", field: "email", email: typed };
  const refused = await clientRefusal();
  if (refused) return { error: refused, email: typed };
  const next = safeNext(form.get("next"));
  const system = getSystemDb();
  const provider = await ssoProviderFor(parsed.data, system);
  if (!provider) return { password: true, email: parsed.data };
  redirect(await askProvider(provider, await holdState(), handoffTarget(next), system));
}

/** An invitation page's path, and the token in it. */
const INVITE_PATH = /^\/invite\/([A-Za-z0-9_-]{43})$/;

const SIGN_UP_ERRORS: Record<Exclude<AuthField, "setupCode">, string> = {
  name: "Enter your name.",
  email: "Enter a valid email address.",
  password: "Use a password of 12 to 128 characters.",
};

/** Longer than any setup code however it's typed, so nothing longer is worth checking. */
const SETUP_CODE_MAX = 64;

export async function signUp(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  // Passwords and full sign-ins stay off domains we don't run (ADR 0063).
  await refuseOnCustomHost();
  const email = text(form, "email");
  const name = text(form, "name");
  const parsed = SignUp.safeParse({ name, email, password: text(form, "password") });
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path[0];
    const field: AuthField = path === "name" || path === "email" ? path : "password";
    return { error: SIGN_UP_ERRORS[field], field, email, name };
  }
  // The form has a setup code field only while the install has no users (the sign-up page asks).
  const askedForCode = form.has("setupCode");
  const setupCode = text(form, "setupCode").trim().slice(0, SETUP_CODE_MAX);
  if (askedForCode && setupCode === "") {
    return { error: SETUP_CODE_MISSING, field: "setupCode", email, name };
  }
  const refused = await clientRefusal();
  if (refused) return { error: refused, email, name };
  const next = safeNext(form.get("next"));
  const verify = emailVerificationRequired();
  try {
    // Signs the new account in, too, unless the address must be confirmed first. After the first
    // account, only an invitation's link lets someone in: its token rides along in `next`.
    const invitationToken = INVITE_PATH.exec(next)?.[1];
    // The emailed link lands on sign-in, which says the address is confirmed, goes on to `next`
    // once they sign in, and says why when the link has expired.
    const body = verify ? { ...parsed.data, callbackURL: confirmedUrl(next) } : parsed.data;
    // The sign-up rule is asked before the address is looked up, so a refusal (the same answer
    // with verification on or off) says nothing about whether the address has an account. The
    // first account brings the setup code the web app printed to its log.
    await signUpWithPassword(body, await headers(), {
      ...(invitationToken ? { invitationToken } : {}),
      ...(setupCode ? { setupCode } : {}),
    });
  } catch (error) {
    // A refusal after the form asked for the code says only that the code didn't work.
    if (askedForCode && signUpRefused(error)) {
      return { error: SETUP_CODE_WRONG, field: "setupCode", email, name };
    }
    return { error: authErrorMessage(error, "sign-up"), email, name };
  }
  if (verify) return { checkEmail: parsed.data.email };
  // Back to the invitation that brought them, if one did.
  redirect(await afterSignIn(next));
}

// Better Auth's session cookies, plain and with the __Secure- prefix it uses over HTTPS.
const sessionCookies = (prefix: string) =>
  ["session_token", "session_data", "dont_remember"].flatMap((name) => [
    `${prefix}.${name}`,
    `__Secure-${prefix}.${name}`,
  ]);

export async function signOut(): Promise<void> {
  // On a custom domain (ADR 0063): this session and the sign-in it came from.
  const at = await currentCustomHost();
  if (at) {
    const ended = await endHeldSession();
    if (ended) noteSignIn("auth.signed_out", ended, await headers());
    redirect(leaveCustomHost(at, "/"));
  }
  // In a session as a member (ADR 0030), signing out ends that session, and only that: the
  // browser's own sign-in, if any, is left alone.
  if (await endCurrentOperateAs()) redirect("/operate-as/ended");
  // A provider's session (ADR 0064) ends with it, and is all there is for someone it signed in.
  const held = await endHeldSession();
  if (held) noteSignIn("auth.signed_out", held, await headers());
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch {
    // A broken or expired session is when people press this most: clear the cookies anyway.
    const jar = await cookies();
    // With workspace subdomains the session cookie is on the parent domain, so it's deleted there.
    const domain = workspaceDomain()?.domain;
    for (const name of sessionCookies(sessionCookiePrefix())) {
      if (!jar.has(name)) continue;
      // A __Secure- cookie can only be replaced by one marked Secure, expired ones included.
      const secure = name.startsWith("__Secure-");
      if (domain) jar.delete({ name, domain, path: "/", secure });
      else if (secure) jar.delete({ name, path: "/", secure });
      else jar.delete(name);
    }
  }
  redirect(sharedUrl("/sign-in"));
}

/**
 * Starts sign-in with Google or Microsoft: off to the provider, then back to `next`. A sign-in the
 * provider or Backcast refuses comes back to the sign-in page, which says why.
 */
export async function signInWith(provider: string, form: FormData): Promise<void> {
  // Passwords and full sign-ins stay off domains we don't run (ADR 0063).
  await refuseOnCustomHost();
  const chosen = signInProviders().find((p) => p === provider);
  if (!chosen) redirect("/sign-in");
  const next = safeNext(form.get("next"));
  const back = next === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`;
  const { url } = await getAuth().api.signInSocial({
    body: { provider: chosen, callbackURL: next, errorCallbackURL: back, newUserCallbackURL: next },
    headers: await headers(),
  });
  if (!url) redirect(back);
  redirect(url);
}
