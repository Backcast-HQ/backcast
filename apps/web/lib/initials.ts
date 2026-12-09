/**
 * Two letters for a name's tile (kit: neutral initials tile): the first letters of the first two
 * words, or the first two letters of a single word. Ignores punctuation such as "(demo)".
 */
export function initials(name: string): string {
  // Whole characters, not UTF-16 units; combining marks stay with their letter.
  const words = (name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((word) => Array.from(word));
  const [first = [], second = []] = words;
  const letters =
    second.length > 0 ? `${first[0] ?? ""}${second[0] ?? ""}` : first.slice(0, 2).join("");
  return letters.toLocaleUpperCase() || "?";
}
