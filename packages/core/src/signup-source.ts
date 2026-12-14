// Where a sign-up came from: the first-touch UTM parameters on the sign-up page's URL, kept on the
// new user (users.signup_source). Nothing in the app shows it; a host reads it as backcast_system.
//
// Pure, with no imports, so the web app's proxy can use it to carry the parameters across a
// Google or Microsoft round trip in a short-lived cookie.

/** The only keys kept, in this order. */
export const SIGNUP_SOURCE_KEYS = ["utm_source", "utm_medium", "utm_campaign"] as const;
export type SignupSourceKey = (typeof SIGNUP_SOURCE_KEYS)[number];

/** Each value is cut to this many characters. */
export const SIGNUP_SOURCE_MAX_LENGTH = 200;

/** The parameters a sign-up came with: at least one key, each a non-empty string. */
export type SignupSource = Partial<Record<SignupSourceKey, string>>;

/** The cookie that carries them from the sign-up page to the account's creation. */
export const SIGNUP_SOURCE_COOKIE = "backcast_signup_source";

/** How long the cookie lasts: long enough for a provider's sign-in, and a form left open a while. */
export const SIGNUP_SOURCE_COOKIE_SECONDS = 60 * 60;

// Control characters (Postgres's jsonb can't hold U+0000) and the line and paragraph separators.
// eslint-disable-next-line no-control-regex
const UNWANTED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // By code point, so a cut never splits a character in two.
  const text = Array.from(value.replace(UNWANTED, "").trim())
    .slice(0, SIGNUP_SOURCE_MAX_LENGTH)
    .join("")
    .trim();
  return text === "" ? null : text;
}

/**
 * The UTM parameters to keep from a sign-up page's query, or null when there are none. Only
 * utm_source, utm_medium and utm_campaign are kept; a key given twice keeps its first value; each
 * value is trimmed and cut to SIGNUP_SOURCE_MAX_LENGTH characters, and an empty one is dropped.
 */
export function signupSourceFromParams(params: URLSearchParams): SignupSource | null {
  const source: SignupSource = {};
  for (const key of SIGNUP_SOURCE_KEYS) {
    const value = clean(params.get(key));
    if (value !== null) source[key] = value;
  }
  return Object.keys(source).length > 0 ? source : null;
}

/**
 * The same rules applied to anything (a parsed cookie, a stored value): only the known keys with
 * string values, cleaned, or null when none is left.
 */
export function cleanSignupSource(input: unknown): SignupSource | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const source: SignupSource = {};
  for (const key of SIGNUP_SOURCE_KEYS) {
    const value = clean(record[key]);
    if (value !== null) source[key] = value;
  }
  return Object.keys(source).length > 0 ? source : null;
}

/** The cookie's value for a source: its parameters as a query string, which is cookie-safe. */
export function signupSourceCookieValue(source: SignupSource): string {
  const params = new URLSearchParams();
  for (const key of SIGNUP_SOURCE_KEYS) {
    const value = source[key];
    if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

/**
 * The source carried in a request's Cookie header, or null when there's no cookie or nothing in it
 * survives the rules above. Anything malformed is ignored rather than thrown on.
 */
export function signupSourceFromCookieHeader(
  header: string | null | undefined,
): SignupSource | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== SIGNUP_SOURCE_COOKIE) continue;
    const raw = part.slice(eq + 1).trim();
    // The value is a query string; a browser or proxy may also have percent-encoded it whole.
    let text = raw;
    if (!raw.includes("=")) {
      try {
        text = decodeURIComponent(raw);
      } catch {
        return null;
      }
    }
    return signupSourceFromParams(new URLSearchParams(text));
  }
  return null;
}
