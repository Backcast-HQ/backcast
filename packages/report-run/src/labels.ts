// Labels inside sentences. Pure and dependency-free, so client components can use it.

/**
 * A label lowercased for a sentence ("Sessions by GA4 channel" gives "sessions by GA4 channel"),
 * keeping its acronyms and names: a word with a second capital, and what's in brackets, which says
 * whose number it is ("Cart revenue (Google Ads)").
 */
export function inSentence(label: string): string {
  return label.replace(/\([^()]*\)|[^\s()]+/g, (word) =>
    word.startsWith("(") || /[A-Z][^A-Z]*[A-Z]/.test(word) ? word : word.toLowerCase(),
  );
}
