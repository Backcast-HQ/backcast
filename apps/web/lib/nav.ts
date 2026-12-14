import type { IconName } from "@backcast/ui";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Active only on this exact path, not the pages under it. */
  exact?: boolean;
  /**
   * For an item at "/": active on the pages under it too, where no other item is. A workspace's
   * home is "/" on its own host (workspace subdomains), and its brands' pages are under it.
   */
  root?: boolean;
  /**
   * A host's link (packages/plugin-api: workspaceLinks), to pages outside the app: a plain link,
   * never the current page.
   */
  host?: boolean;
  /**
   * Never active on pages under this path. The Brands item isn't lit on a brand's pages, where
   * the brand's own section in the menu lights the page.
   */
  notUnder?: string;
  /**
   * Lit on this path and the pages under it, where `href` is only where the link lands: Settings
   * goes to its first tab, and is lit on every tab.
   */
  section?: string;
}

/** Whether a nav item is the current page: its path, or (unless exact) a page under it. */
export function isActive(
  pathname: string,
  item: Pick<NavItem, "href" | "exact" | "root" | "notUnder" | "section">,
): boolean {
  const path = trimSlash(pathname);
  const href = trimSlash(item.section ?? item.href);
  if (item.notUnder !== undefined) {
    const under = trimSlash(item.notUnder);
    if (path === under || path.startsWith(`${under}/`)) return false;
  }
  if (path === href) return true;
  if (item.exact) return false;
  // Every page is under "/", so the root is active exactly, unless it's marked as a root item.
  if (href === "/") return item.root === true;
  return path.startsWith(`${href}/`);
}

/**
 * The nav item for the current page: the most specific one that's active, so a page under two
 * items ("/w/demo" and "/w/demo/settings/api-keys") lights only the nearer one.
 */
export function activeHref(pathname: string, items: readonly NavItem[]): string | undefined {
  let best: NavItem | undefined;
  const reach = (item: NavItem) => (item.section ?? item.href).length;
  for (const item of items) {
    if (item.host) continue;
    if (isActive(pathname, item) && (best === undefined || reach(item) > reach(best))) {
      best = item;
    }
  }
  return best?.href;
}

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}
