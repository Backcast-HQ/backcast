// Labels inside sentences. Pure and dependency-free, so client components can use it.

/** A label lowercased for a sentence ("Sessions by GA4 channel"), keeping a leading acronym. */
export function inSentence(label: string): string {
  const [first = ""] = label.split(" ");
  return first.length > 1 && first === first.toUpperCase() && /[A-Z]/.test(first)
    ? `${first}${label.slice(first.length).toLowerCase()}`
    : label.toLowerCase();
}
