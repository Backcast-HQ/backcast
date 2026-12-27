import { REDACTED, Secret } from "./secret.ts";

/** Keys whose values are never logged, matched case-insensitively anywhere in the key. */
const SENSITIVE_KEY =
  /passw(or)?d|passphrase|secret|token|api[-_]?key|authori[sz]ation|cookie|credential|private[-_]?key|signature|dsn/i;

const PATTERNS: [RegExp, string][] = [
  // Authorization header values written into a message.
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  // Passwords in connection strings: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^:/?#\s]+:)[^@/?#\s]+@/gi, `$1${REDACTED}@`],
  // A share link's token in its page's path, /r/<id>_<secret> (ADR 0020): the link works for
  // anyone who has it.
  [/(\/r\/)[a-z0-9]{16}_[A-Za-z0-9_-]{20,}/g, `$1${REDACTED}`],
  // A session-as-a-member link's token in its path, /operate-as/<token> (ADR 0030): until it's
  // opened, it signs in as the member.
  [/(\/operate-as\/)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, `$1${REDACTED}`],
  // An invitation's token in its link's path, /invite/<token>: until it's accepted or expires, it
  // lets the invited address join with the invitation's role.
  [/(\/invite\/)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, `$1${REDACTED}`],
  // An unsubscribe link's token (ADR 0059), on its page and its one-click address: it stops
  // somebody's email.
  [/(\/unsubscribe\/)[a-z0-9]{16}_[A-Za-z0-9_-]{20,}/g, `$1${REDACTED}`],
  // Credentials passed in query strings.
  [
    /([?&](?:access_token|refresh_token|id_token|token|code|api_key|apikey|key|client_secret|secret|password|signature|sig)=)[^&#\s]+/gi,
    `$1${REDACTED}`,
  ],
];

/** Scrubs credential-shaped text from a string. */
export function redactText(text: string): string {
  return PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

/**
 * Returns a copy of `value` that is safe to log: values under sensitive keys and `Secret`s become
 * "[redacted]", and strings are scrubbed with `redactText`. Errors keep their name, message and
 * stack, scrubbed. Cycles and depth beyond 12 are cut off.
 */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value instanceof Secret) return REDACTED;
  if (typeof value === "string") return redactText(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  if (depth >= 12) return "[truncated]";
  seen.add(value);

  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name,
      message: redactText(value.message),
    };
    if (value.stack) out.stack = redactText(value.stack);
    if (value.cause !== undefined) out.cause = redact(value.cause, depth + 1, seen);
    return out;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1, seen);
  }
  return out;
}
