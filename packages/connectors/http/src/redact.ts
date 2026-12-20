// Every appearance of a login's secrets, and of the values made from them, replaced with
// `[redacted]`: raw, percent-encoded and JSON-escaped. It runs over every message the connector
// logs or throws, every test-request result and every row a sync lands, because an endpoint on the
// API's origin that echoes its input would otherwise put a secret where every member can read it.
// Plain string search, no regular expressions: a secret is data, never a pattern.

export const REDACTED = "[redacted]";

/** Shorter than this, a value is too common to hunt for (a one-letter password would eat text). */
const MIN_LENGTH = 4;

/** Percent-escapes with lowercase hex digits, as some servers write them. */
const lowerHex = (text: string) => {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "%" && i + 2 < text.length) {
      out += `%${text.slice(i + 1, i + 3).toLowerCase()}`;
      i += 2;
    } else out += text.charAt(i);
  }
  return out;
};

/** The given characters of JSON-escaped text as \u00XX escapes, in either case of hex. */
function unicodeEscaped(json: string, chars: string, upper: boolean): string {
  let out = "";
  for (const ch of json) {
    if (chars.includes(ch)) {
      const hex = ch.charCodeAt(0).toString(16).padStart(4, "0");
      out += `\\u${upper ? hex.toUpperCase() : hex}`;
    } else out += ch;
  }
  return out;
}

/**
 * The ways a secret turns up in a response: raw, percent- and form-encoded (either case of hex),
 * and JSON-escaped the way common servers write it: JSON.stringify's, PHP's `\/`, and Go's and
 * others' `\u00XX` for HTML-sensitive or all punctuation.
 */
function variants(value: string): string[] {
  const out = new Set<string>([value]);
  const percent = encodeURIComponent(value);
  const form = new URLSearchParams({ v: value }).toString().slice(2);
  for (const v of [percent, form]) {
    out.add(v);
    out.add(lowerHex(v));
  }
  const json = JSON.stringify(value).slice(1, -1);
  out.add(json);
  out.add(json.replaceAll("/", "\\/"));
  let punctuation = "";
  for (const ch of value) {
    const c = ch.charCodeAt(0);
    const alnum = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    if (c < 128 && !alnum && ch !== "\\" && ch !== '"') punctuation += ch;
  }
  for (const upper of [false, true]) {
    out.add(unicodeEscaped(json, "&<>", upper));
    out.add(unicodeEscaped(json, punctuation, upper));
  }
  return [...out];
}

export interface Redactor {
  /** The text with every secret replaced, and whether anything was. */
  text(value: string): string;
  changed(value: string): boolean;
  /** Whether there is anything to hunt for. */
  readonly active: boolean;
}

/** A redactor for these secret values (and anything derived from them, passed in too). */
export function redactor(values: readonly string[]): Redactor {
  const needles = [
    ...new Set(values.filter((v) => v.length >= MIN_LENGTH).flatMap(variants)),
  ].filter((n) => n.length >= MIN_LENGTH);
  // Longest first, so a value inside another is never half replaced.
  needles.sort((a, b) => b.length - a.length);
  const text = (value: string) => {
    let out = value;
    for (const n of needles) if (out.includes(n)) out = out.split(n).join(REDACTED);
    return out;
  };
  return {
    text,
    changed: (value) => needles.some((n) => value.includes(n)),
    active: needles.length > 0,
  };
}

/** The values a login's secrets make: each secret, Basic auth's pieces, an OAuth token. */
export function secretValues(
  secrets: Readonly<Record<string, string>>,
  derived: Readonly<Record<string, string>>,
): string[] {
  const out = [...Object.values(secrets), ...Object.values(derived)];
  const basic = derived.basic;
  if (basic?.startsWith("Basic ")) {
    out.push(basic.slice("Basic ".length));
    out.push(`${secrets.username ?? ""}:${secrets.password ?? ""}`);
  }
  return out;
}
