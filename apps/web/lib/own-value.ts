/**
 * What a table has under a key that came from an address or a form, or undefined. Plain indexing also
 * finds what every object has: `table["constructor"]` is a function, and a page that shows it breaks.
 */
export function ownValue<T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}
