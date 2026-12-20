// Domains as people type them and as Semrush reads them: a lowercase host, without a scheme, path,
// port or leading `www.`. Parsed with plain string steps, never a backtracking pattern, since the
// input is whatever someone pastes.

const LABEL_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789-";

/** Whether one dot-separated part of a host is valid: 1 to 63 letters, digits or inner hyphens. */
function isLabel(label: string): boolean {
  if (label.length < 1 || label.length > 63) return false;
  if (label.startsWith("-") || label.endsWith("-")) return false;
  for (const ch of label) if (!LABEL_CHARS.includes(ch)) return false;
  return true;
}

/** Whether a string is already a host as Backcast stores it. */
export function isHost(value: string): boolean {
  if (value.length < 3 || value.length > 253) return false;
  const labels = value.split(".");
  if (labels.length < 2) return false;
  // The last part is a top-level domain: never all digits (an IP address isn't a domain).
  const tld = labels.at(-1) ?? "";
  if ([...tld].every((ch) => ch >= "0" && ch <= "9")) return false;
  return labels.every(isLabel);
}

/**
 * A domain from what someone typed or Semrush listed (`https://www.Example.com/shop` is
 * `example.com`), or null when it isn't one.
 */
export function normalizeDomain(input: string): string | null {
  let s = input.trim().toLowerCase();
  const scheme = s.indexOf("://");
  if (scheme !== -1) s = s.slice(scheme + 3);
  for (const stop of ["/", "?", "#"]) {
    const at = s.indexOf(stop);
    if (at !== -1) s = s.slice(0, at);
  }
  const at = s.lastIndexOf("@");
  if (at !== -1) s = s.slice(at + 1);
  const port = s.indexOf(":");
  if (port !== -1) s = s.slice(0, port);
  if (s.endsWith(".")) s = s.slice(0, -1);
  if (s.startsWith("www.")) s = s.slice("www.".length);
  return isHost(s) ? s : null;
}
