// The connections an add just made, carried to the brand's Connections page so it can show them:
// the list keeps its order (platform, then name), so a new one can land anywhere in it, out of
// sight. Pure, so it's tested without a database.
import { listOf } from "./notices.ts";

/** The Connections page's parameter naming the connections just added, comma separated. */
export const ADDED_PARAM = "added";

/** The brand's Connections page (`path`), marking these connections as just added. */
export function addedConnectionsPath(path: string, ids: readonly string[]): string {
  return ids.length === 0 ? path : `${path}?${ADDED_PARAM}=${ids.join(",")}`;
}

/**
 * The listed connections the parameter names as just added, in the list's order. Anything else in
 * it (a removed connection, another brand's, a typo) is ignored, so a link never marks what
 * isn't on the page.
 */
export function addedConnections<C extends { id: string }>(
  value: string | string[] | undefined,
  listed: readonly C[],
): C[] {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return [];
  const ids = new Set(raw.split(","));
  return listed.filter((c) => ids.has(c.id));
}

/** Most names the message lists; past that it gives the count only, to stay short. */
const NAMED = 3;

/** What the page says, in a polite live region, about the connections just added. */
export function addedMessage(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `Connected ${names[0]}. It's marked New in the list.`;
  const which = names.length <= NAMED ? `: ${listOf(names)}` : "";
  return `Connected ${names.length} accounts${which}. They're marked New in the list.`;
}
