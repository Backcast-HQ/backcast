import type { IconName } from "@backcast/ui";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Active only on this exact path, not the pages under it. */
  exact?: boolean;
}

/** Whether a nav item is the current page: its path, or (unless exact) a page under it. */
export function isActive(pathname: string, item: Pick<NavItem, "href" | "exact">): boolean {
  const path = trimSlash(pathname);
  const href = trimSlash(item.href);
  if (path === href) return true;
  // Every page is under "/", so the root is only ever active exactly.
  if (item.exact || href === "/") return false;
  return path.startsWith(`${href}/`);
}

/**
 * The nav item for the current page: the most specific one that's active, so a page under two
 * items ("/w/demo" and "/w/demo/settings/api-keys") lights only the nearer one.
 */
export function activeHref(pathname: string, items: readonly NavItem[]): string | undefined {
  let best: string | undefined;
  for (const item of items) {
    if (isActive(pathname, item) && (best === undefined || item.href.length > best.length)) {
      best = item.href;
    }
  }
  return best;
}

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}
