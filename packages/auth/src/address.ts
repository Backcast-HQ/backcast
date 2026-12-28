// An email address as it's compared here: trimmed and lowercase.

/**
 * An address somebody else gave (a provider, a form), as it's compared here, or null for one that
 * would turn into a different address. Some characters outside ASCII become ASCII letters when
 * lowercased or normalized (the Kelvin sign becomes "k", a full-width "a" becomes "a"), so proof of
 * one address would be taken for proof of another.
 */
export function plainAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim();
  for (const char of address) {
    if (char <= "\u007f") continue;
    const folded = `${char.toLowerCase()}${char.normalize("NFKC").toLowerCase()}`;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u007f]/.test(folded)) return null;
  }
  return address.toLowerCase();
}
