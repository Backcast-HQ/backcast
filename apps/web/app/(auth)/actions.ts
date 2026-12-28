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
import { clientAddress, trustedProxyHops } from "../../lib/client-address.ts";
import { endCurrentOperateAs } from "../../lib/operate-as.ts";
import { secureCookie } from "../../lib/operate-as-cookie.ts";
import { rateLimiter } from "../../lib/rate-limits.ts";
import {
  DEVICE_COOKIE_SECONDS,
  deviceCookieName,
  deviceId,
  failedSignInKey,
  newDeviceToken,
} from "../../lib/sign-in-device.ts";
import { getSystemDb } from "../../lib/db.ts";
import { afterSignIn, handoffTarget } from "../../lib/handoff.ts";
import { holdState } from "../../lib/sso-state.ts";
import { askProvider, ssoProviderFor } from "../../lib/sso.ts";
import {
  currentCustomHost,
  endHeldSession,
  forgetHeldSession,
  heldSession,
  leaveCustomHost,
} from "../../lib/workspace-session.ts";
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

const Email = z.string().trim().toLowerCase().pipe(z.email());

const SignIn = z.object({ email: Email, password: z.string().min(1).max(128) });
const SignUp = z.object({
  name: z.string().trim().min(1).max(200),
  email: Email,
  password: z.string().min(12).max(128),
});

// Better Auth's own limiter can't tell callers apart with IP tracking off, so its HTTP sign-in and
// sign-up routes are disabled in @backcast/auth. These forms are the only way in, and they count
// attempts themselves. Every attempt counts against the client's address, when a trusted proxy gives one
// (BACKCAST_TRUSTED_PROXY_HOPS); without one X-Forwarded-For is ignored, as the client could have
// written it, and Next gives server actions no socket address. Only failed sign-ins count against an
// account: per browser where the account signed in before (a device cookie), else per address where
// there is one, else for the account alone. So someone guessing can't spend the owner's attempts and
// lock them out, even with no address to tell them apart. Every web process shares the counts
// (lib/rate-limits.ts).
const WINDOW_MS = 15 * 60_000;
const perClient = rateLimiter({ scope: "auth:client", limit: 50, windowMs: WINDOW_MS });
const failedSignIns = rateLimiter({ scope: "auth:failed", limit: 10, windowMs: WINDOW_MS });

/** Said when the attempt limits can't be counted: the attempt is refused, never let through. */
const LIMITS_UNAVAILABLE = "Sign-in is unavailable for a moment. Try again shortly.";

/** Logs a limit that couldn't be counted, by the error's class only. */
function limitFailed(error: unknown): void {
  console.warn("sign-in limit not counted:", error instanceof Error ? error.name : "unknown");
}

async function requestClient(): Promise<string | null> {
  return clientAddress((await headers()).get("x-forwarded-for"), trustedProxyHops());
}

function tooMany(wait: number): string | null {
  if (wait === 0) return null;
  const minutes = Math.max(1, Math.ceil(wait / 60));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Leaves for the shared host when this is a custom domain: its forms take passwords, not this one. */
async function refuseOnCustomHost(): Promise<void> {
  const at = await currentCustomHost();
  if (at) redirect(leaveCustomHost(at, "/"));
}

export async function signIn(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  // Passwords and full sign-ins stay off domains we don't run (ADR 0063).
  await refuseOnCustomHost();
  const email = text(form, "email");
  const parsed = SignIn.safeParse({ email, password: text(form, "password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };
  // The limiter's keys and the device cookie are made from the email alone, parsed on its own so
  // nothing derived from the password ever reaches them.
  const address = Email.parse(email);
  const client = await requestClient();
  // A browser where this account signed in before counts its failures apart (lib/sign-in-device.ts).
  const jar = await cookies();
  const secret = process.env.BACKCAST_AUTH_SECRET;
  const deviceCookie = secret ? deviceCookieName(address, secret) : null;
  const deviceToken = deviceCookie ? jar.get(deviceCookie)?.value : undefined;
  const device = secret ? deviceId(deviceToken, address, secret) : null;
  const account = failedSignInKey(address, { device, client });
  let counts: [number, number];
  try {
    counts = await Promise.all([failedSignIns.wait(account), client ? perClient.hit(client) : 0]);
  } catch (error) {
    limitFailed(error);
    return { error: LIMITS_UNAVAILABLE, email };
  }
  const wait = tooMany(Math.max(...counts));
  if (wait) return { error: wait, email };
  const next = safeNext(form.get("next"));
  try {
    // With verification on, an unconfirmed account's sign-in mails a fresh link, which lands back
    // here on its way to `next`. Unused otherwise: this action does its own redirect.
    const body = emailVerificationRequired()
      ? { ...parsed.data, callbackURL: confirmedUrl(next) }
      : parsed.data;
    await getAuth().api.signInEmail({ body, headers: await headers() });
  } catch (error) {
    // For the audit logs of the account's workspaces, if there's such an account: looked up after
    // the answer, which is the same either way.
    if (signInFailed(error)) {
      noteSignIn("auth.sign_in_failed", { email: address }, await headers());
    }
    // A failure that can't be counted fails closed: the answer says nothing about the password.
    try {
      await failedSignIns.hit(account);
    } catch (limitError) {
      limitFailed(limitError);
      return { error: LIMITS_UNAVAILABLE, email };
    }
    return { error: authErrorMessage(error, "sign-in"), email };
  }
  // A provider's session for someone else in this browser (ADR 0064) isn't this person's.
  if ((await heldSession())?.user.email !== address) forgetHeldSession(jar);
  // Signed in already: a reset that fails only leaves fewer attempts until the window ends.
  await failedSignIns.reset(account).catch(limitFailed);
  if (secret && deviceCookie) {
    // Kept, or made on this browser's first sign-in as the account, and renewed for a year.
    jar.set(deviceCookie, device && deviceToken ? deviceToken : newDeviceToken(address, secret), {
      httpOnly: true,
      sameSite: "lax",
      secure: secureCookie(),
      path: "/",
      maxAge: DEVICE_COOKIE_SECONDS,
    });
  }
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
  const parsed = Email.safeParse(typed);
  if (!parsed.success)
    return { error: "Enter a valid email address.", field: "email", email: typed };
  const client = await requestClient();
  try {
    const wait = tooMany(client ? await perClient.hit(client) : 0);
    if (wait) return { error: wait, email: typed };
  } catch (error) {
    limitFailed(error);
    return { error: LIMITS_UNAVAILABLE, email: typed };
  }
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
  const client = await requestClient();
  let fromClient: number;
  try {
    fromClient = client ? await perClient.hit(client) : 0;
  } catch (error) {
    limitFailed(error);
    return { error: LIMITS_UNAVAILABLE, email, name };
  }
  const wait = tooMany(fromClient);
  if (wait) return { error: wait, email, name };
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
