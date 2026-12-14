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
