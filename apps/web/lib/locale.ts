/**
 * The reader's preferred locale from an Accept-Language header, for formatting numbers and dates;
 * undefined (the runtime's default) when there's none we can use.
 */
export function pickLocale(acceptLanguage: string | null): string | undefined {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim();
    if (!tag || tag === "*") continue;
    try {
      const [canonical] = Intl.getCanonicalLocales(tag);
      if (canonical) return canonical;
    } catch {
      // Not a language tag: try the next one.
    }
  }
  return undefined;
}
