import type { HostLink } from "@backcast/plugin-api";
import type { NavItem } from "./nav.ts";
import { workspacePath } from "./workspace-hosts.ts";

/**
 * The workspace's menu: its brands, health and settings pages (AI's only with `ai`), then any links a host adds for
 * this member (already checked as safe: lib/host-links.ts).
 */
export function workspaceNav(
  slug: string,
  hostLinks: readonly HostLink[] = [],
  options: { ai?: boolean } = {},
): NavItem[] {
  return [
    {
      href: workspacePath(slug),
      label: "Brands",
      icon: "brands",
      root: true,
      notUnder: workspacePath(slug, "/b"),
    },
    { href: workspacePath(slug, `/health`), label: "Health", icon: "sync" },
    { href: workspacePath(slug, `/settings/members`), label: "Members", icon: "members" },
    { href: workspacePath(slug, `/settings/apps`), label: "Apps", icon: "connect" },
    { href: workspacePath(slug, `/settings/api-keys`), label: "API keys", icon: "code" },
    // The assistant's settings, in preview behind BACKCAST_AI=on (ADR 0024).
    ...(options.ai
      ? [{ href: workspacePath(slug, `/settings/ai`), label: "AI", icon: "spark" } as NavItem]
      : []),
    { href: workspacePath(slug, `/settings/notifications`), label: "Notifications", icon: "bell" },
    ...hostLinks.map((link): NavItem => ({
      href: link.href,
      label: link.label,
      icon: "settings",
      host: true,
    })),
  ];
}
