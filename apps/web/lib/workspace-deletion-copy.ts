// Words about a workspace's deletion that the browser shows too, so no server-only imports.

/** A deletion's date and time, the same on every page and in UTC: "December 20, 2026, 10:00 AM UTC". */
export function deletionDate(at: Date): string {
  return `${new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(at)} UTC`;
}

/** Whether what was typed confirms the workspace: its slug, ignoring case and surrounding space. */
export function confirmsSlug(typed: string, slug: string): boolean {
  return typed.trim().toLowerCase() === slug.toLowerCase();
}

const plurals = new Intl.PluralRules("en-US");

/**
 * What the delete dialog says goes, for a workspace with `brands` brands and `members` people:
 * the brands (or the workspace itself, with none), then who loses access.
 */
export function deletionSummary(brands: number, members: number): string {
  const what =
    brands === 0
      ? "This deletes the workspace and everything in it"
      : plurals.select(brands) === "one"
        ? "This deletes the workspace's 1 brand and everything in it"
        : `This deletes the workspace's ${brands} brands and everything in them`;
  const who =
    plurals.select(members) === "one"
      ? "The one person in it loses access"
      : `The ${members} people in it lose access`;
  return `${what}: connections, reports, targets, all synced data and stored credentials. ${who}, and anyone who belongs to no other workspace loses their account, you included.`;
}
