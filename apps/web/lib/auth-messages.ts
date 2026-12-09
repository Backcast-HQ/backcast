// What the sign-in and sign-up forms say when Better Auth refuses. Plain and calm (kit voice): say
// what happened and what to do, never echo the server's own wording.

export type AuthForm = "sign-in" | "sign-up";

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match an account.",
  INVALID_EMAIL: "Enter a valid email address.",
  PASSWORD_TOO_SHORT: "Use a password of at least 12 characters.",
  PASSWORD_TOO_LONG: "Use a password of at most 128 characters.",
  USER_ALREADY_EXISTS: "There's already an account with that email. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "There's already an account with that email. Sign in instead.",
};

const INVITE_ONLY =
  "Sign-up is by invitation only. Ask the person who runs this Backcast to invite you.";

/** The message for a Better Auth error, or a fallback for anything unexpected. */
export function authErrorMessage(error: unknown, form: AuthForm): string {
  const { status, code } = describe(error);
  if (code && MESSAGES[code]) return MESSAGES[code];
  // Sign-up's database hook refuses everyone after the first person (onlyFirstUser).
  if (form === "sign-up" && status === "FORBIDDEN") return INVITE_ONLY;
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
 * Anything else (another origin, `//host`, a backslash trick) goes home.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== "string") return "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  // Control characters (a newline, say) have no place in a path.
  for (const char of next) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return "/";
  }
  return next;
}

/** The sign-in page, set to send the person back to `next` after (if it's safe to). */
export function signInUrl(next: unknown): string {
  const target = safeNext(next);
  return target === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(target)}`;
}
