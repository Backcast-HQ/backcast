// What the sign-in and sign-up forms say when Better Auth refuses. Plain and calm (kit voice): say
// what happened and what to do, never echo the server's own wording.
import { isOwnOrigin, workspaceDomain } from "./workspace-hosts.ts";

export type AuthForm = "sign-in" | "sign-up";

const ALREADY_EXISTS =
  "There's already an account with that email. Sign in instead, the way you did before. If you don't remember your password, you can set a new one there.";

/** What's wrong with a new password. */
export const PASSWORD_PROBLEMS = {
  too_short: "Use a password of at least 12 characters.",
  too_long: "Use a password of at most 128 characters.",
} as const;

const MESSAGES: Record<string, string> = {
  // The same for everyone: which of these it is would tell who has an account, and how they sign in.
  INVALID_EMAIL_OR_PASSWORD:
    "That email and password don't match an account. If you've signed in here another way, such as with Google or Microsoft, use that. Or set a new password with “Forgot your password?”.",
  INVALID_EMAIL: "Enter a valid email address.",
  PASSWORD_TOO_SHORT: PASSWORD_PROBLEMS.too_short,
  PASSWORD_TOO_LONG: PASSWORD_PROBLEMS.too_long,
  // Only after the sign-up rule let the address in (an invitation's link for it): a refused
  // address never reaches the account lookup.
  USER_ALREADY_EXISTS: ALREADY_EXISTS,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: ALREADY_EXISTS,
  // Only after the right password (BACKCAST_EMAIL_VERIFICATION). Signing in sends a fresh link
  // unless an hourly limit is reached, so this doesn't promise one.
  EMAIL_NOT_VERIFIED:
    "Confirm your email address first: follow the link we emailed you, then sign in. If you can't find it, signing in again sends another, up to 5 an hour.",
};

/**
 * Said to everyone the sign-up rule refuses, whether or not the address already has an account,
 * so the form can't tell anyone which addresses do. The same with email verification on or off.
 */
export const SIGN_UP_NEEDS_INVITATION =
  "Sign-up needs an invitation link. If you already have an account, sign in instead.";

/** Said when the setup code field, shown only before the first account exists, is left empty. */
export const SETUP_CODE_MISSING =
  "Enter the setup code. It's in the web app's log, printed when it started.";

/**
 * Said when the sign-up rule refuses a sign-up that brought a setup code. It says nothing about
 * why: a wrong code, a replaced one, or an account made in the meantime all read the same.
 */
export const SETUP_CODE_WRONG =
  "That setup code didn't work. Use the newest one in the web app's log: each restart prints a new one.";

/**
 * Whether the sign-up rule refused the sign-up (allowSignUp): a 403, or a 422 with this code when
 * verification is on.
 */
export function signUpRefused(error: unknown): boolean {
  const { status, code } = describe(error);
  if (code && MESSAGES[code]) return false;
  return code === "SIGN_UP_NOT_ALLOWED" || status === "FORBIDDEN";
}

/**
 * Whether a sign-in failed because of what was typed: a password that doesn't match, or the right
 * one for an address that isn't confirmed yet. Not a database or a setting that failed.
 */
export function signInFailed(error: unknown): boolean {
  const { status, code } = describe(error);
  return status === "UNAUTHORIZED" || code === "EMAIL_NOT_VERIFIED";
}

/** The message for a Better Auth error, or a fallback for anything unexpected. */
export function authErrorMessage(error: unknown, form: AuthForm): string {
  const { status, code } = describe(error);
  if (code && MESSAGES[code]) return MESSAGES[code];
  // The sign-up rule refused the address: everyone after the first person without an invitation's
  // link, and the first without the setup code (firstOrInvited).
  if (form === "sign-up" && signUpRefused(error)) return SIGN_UP_NEEDS_INVITATION;
  if (status === "TOO_MANY_REQUESTS") return "Too many attempts. Wait a minute and try again.";
  return form === "sign-in"
    ? "We couldn't sign you in. Try again in a moment."
    : "We couldn't create your account. Try again in a moment.";
}

function describe(error: unknown): { status?: string; code?: string } {
  if (typeof error !== "object" || error === null) return {};
  const status = "status" in error && typeof error.status === "string" ? error.status : undefined;
  const body = "body" in error && typeof error.body === "object" ? error.body : null;
  const code =
    body !== null && "code" in body && typeof body.code === "string" ? body.code : undefined;
  return { ...(status ? { status } : {}), ...(code ? { code } : {}) };
}

/**
 * Where to go after signing in: the page that sent the person here, if it's a path on this site.
 * With workspace subdomains, also a full address on one of this install's hosts (a workspace's
 * page, which is on another host than sign-in). Anything else (another origin, `//host`, a
 * backslash trick) goes home.
 */
export function safeNext(
  next: unknown,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (typeof next !== "string") return "/";
  // Control characters (a newline, say) have no place in a path or an address.
  for (const char of next) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return "/";
  }
  if (next.includes("\\")) return "/";
  const config = /^https?:\/\//i.test(next) ? workspaceDomain(env) : null;
  if (config) {
    const url = URL.parse(next);
    return url && isOwnOrigin(config, url) ? url.toString() : "/";
  }
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

/** The sign-in page, set to send the person back to `next` after (if it's safe to). */
export function signInUrl(next: unknown): string {
  const target = safeNext(next);
  return target === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(target)}`;
}

/**
 * Where an emailed confirmation link lands once it has confirmed the address: sign-in, which says
 * so and then goes on to `next`. A link that didn't work lands here too, with `error` added.
 */
export function confirmedUrl(next: unknown): string {
  const url = signInUrl(next);
  return `${url}${url.includes("?") ? "&" : "?"}confirmed=1`;
}

/**
 * What to say when Google or Microsoft sign-in comes back refused: Better Auth adds an `error` code
 * to the sign-in page's address. Null when there's none.
 */
export function socialErrorMessage(code: unknown): string | null {
  if (typeof code !== "string" || code === "") return null;
  if (code === "unable_to_create_user") {
    return "That account can't sign in here. Google and Microsoft sign-in work for people who already use this Backcast, or who have an invitation for that email address.";
  }
  // Taken for somebody else's by its look (packages/auth's address.ts), or none at all.
  if (code === "email_not_found") {
    return "That account didn't give us an email address we can use. Sign in another way.";
  }
  if (code === "sso_refused") {
    return "Your organization's sign-in didn't work. Start again from here, or ask whoever runs it to check your access.";
  }
  if (code === "access_denied") return "Sign-in was canceled.";
  // From an emailed confirmation link (BACKCAST_EMAIL_VERIFICATION) that didn't work.
  if (code === "TOKEN_EXPIRED" || code === "INVALID_TOKEN" || code === "USER_NOT_FOUND") {
    return "That confirmation link has expired or isn't valid. Sign in with your password and we'll send a new one.";
  }
  if (code.startsWith("state_") || code === "please_restart_the_process") {
    return "That sign-in took too long or was interrupted. Try again.";
  }
  return "Sign-in didn't work. Try again, or sign in with your password.";
}
