// Links a host's plugin hands the core to show (packages/plugin-api: HostLink). They come from code
// the core doesn't control, so each is checked before it reaches a page: only a path on this host
// or an http(s) URL is shown, never `javascript:` or a protocol-relative `//elsewhere`.
import type { HostLink } from "@backcast/plugin-api";

const MAX_LABEL = 80;

/** The link's href if it's safe to show: a path on this host, or an absolute http(s) URL. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || href === "") return null;
  // Browsers drop tabs and newlines from a URL, so "/\t/x" would become "//x": allow no spaces or
  // control characters at all.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f]/.test(href)) return null;
  // A path on this host. "//x" and "/\x" are read by browsers as another host.
  if (href.startsWith("/")) {
    return href.startsWith("//") || href.startsWith("/\\") ? null : href;
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

/** Whether `href` leaves the app: an absolute URL, as opposed to a path on this host. */
export function isAbsolute(href: string): boolean {
  return !href.startsWith("/");
}

/** The link with a safe href and a label to show, or null if it has neither. */
export function safeLink(link: unknown): HostLink | null {
  if (typeof link !== "object" || link === null) return null;
  const { label, href } = link as Record<string, unknown>;
  const safe = safeHref(href);
  if (!safe || typeof label !== "string") return null;
  const text = label.trim().slice(0, MAX_LABEL);
  return text ? { label: text, href: safe } : null;
}

/** The safe links of a list, in order; anything else is dropped. */
export function safeLinks(links: unknown): HostLink[] {
  if (!Array.isArray(links)) return [];
  return links.map(safeLink).filter((link): link is HostLink => link !== null);
}
