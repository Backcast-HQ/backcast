"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getAuth, serializeSignUp, signInProviders } from "../../lib/auth.ts";
import { authErrorMessage, safeNext } from "../../lib/auth-messages.ts";
import { clientAddress, trustedProxyHops } from "../../lib/client-address.ts";
import { Throttle } from "../../lib/throttle.ts";
import { sessionCookiePrefix, sharedUrl, workspaceDomain } from "../../lib/workspace-hosts.ts";

export type AuthField = "name" | "email" | "password";

export interface AuthFormState {
  error?: string;
  /** The field the error is about, if one is. */
  field?: AuthField;
  /** Echoed back so a failed attempt doesn't clear what was typed (never the password). */
  email?: string;
  name?: string;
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
// (BACKCAST_TRUSTED_PROXY_HOPS). Only failed sign-ins count against an account, and per address
// where there is one, so someone guessing can't spend the owner's attempts and lock them out.
const WINDOW_MS = 15 * 60_000;
const perClient = new Throttle({ limit: 50, windowMs: WINDOW_MS });
const failedSignIns = new Throttle({ limit: 10, windowMs: WINDOW_MS });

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

export async function signIn(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  const email = text(form, "email");
  const parsed = SignIn.safeParse({ email, password: text(form, "password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };
  const client = await requestClient();
  const account = client ? `${parsed.data.email} ${client}` : parsed.data.email;
  const wait = tooMany(Math.max(failedSignIns.wait(account), client ? perClient.hit(client) : 0));
  if (wait) return { error: wait, email };
  try {
    await getAuth().api.signInEmail({ body: parsed.data, headers: await headers() });
  } catch (error) {
    failedSignIns.hit(account);
    return { error: authErrorMessage(error, "sign-in"), email };
  }
  failedSignIns.reset(account);
  redirect(safeNext(form.get("next")));
}

/** An invitation page's path, and the token in it. */
const INVITE_PATH = /^\/invite\/([A-Za-z0-9_-]{43})$/;

const SIGN_UP_ERRORS: Record<AuthField, string> = {
  name: "Enter your name.",
  email: "Enter a valid email address.",
  password: "Use a password of 12 to 128 characters.",
};

export async function signUp(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  const email = text(form, "email");
  const name = text(form, "name");
  const parsed = SignUp.safeParse({ name, email, password: text(form, "password") });
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path[0];
    const field: AuthField = path === "name" || path === "email" ? path : "password";
    return { error: SIGN_UP_ERRORS[field], field, email, name };
  }
  const client = await requestClient();
  const wait = tooMany(client ? perClient.hit(client) : 0);
  if (wait) return { error: wait, email, name };
  try {
    const requestHeaders = await headers();
    // Signs the new account in, too. One sign-up at a time, so two can't both be the first. After
    // the first, only an invitation's link lets someone in: its token rides along in `next`.
    const invitationToken = INVITE_PATH.exec(safeNext(form.get("next")))?.[1];
    await serializeSignUp(
      () => getAuth().api.signUpEmail({ body: parsed.data, headers: requestHeaders }),
      invitationToken ? { invitationToken } : {},
    );
  } catch (error) {
    return { error: authErrorMessage(error, "sign-up"), email, name };
  }
  // Back to the invitation that brought them, if one did.
  redirect(safeNext(form.get("next")));
}

// Better Auth's session cookies, plain and with the __Secure- prefix it uses over HTTPS.
const sessionCookies = (prefix: string) =>
  ["session_token", "session_data", "dont_remember"].flatMap((name) => [
    `${prefix}.${name}`,
    `__Secure-${prefix}.${name}`,
  ]);

export async function signOut(): Promise<void> {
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
