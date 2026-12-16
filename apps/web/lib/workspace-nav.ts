import type { HostLink, HostLinkIcon } from "@backcast/plugin-api";
import type { MembershipRole } from "@backcast/db";
import type { IconName } from "@backcast/ui";
import type { NavItem } from "./nav.ts";
import { workspacePath } from "./workspace-hosts.ts";

/**
 * The workspace's menu: its brands, health and settings, then any links a host adds for this
 * member (already checked as safe: lib/host-links.ts). Settings is one item; its pages are tabs on
 * the Settings page (`settingsNav`).
 */
export function workspaceNav(slug: string, hostLinks: readonly HostLink[] = []): NavItem[] {
  return [
    {
      href: workspacePath(slug),
      label: "Brands",
      icon: "brands",
      root: true,
      notUnder: workspacePath(slug, "/b"),
    },
    { href: workspacePath(slug, `/health`), label: "Health", icon: "sync" },
    {
      href: settingsHome(slug),
      label: "Settings",
      icon: "settings",
      section: workspacePath(slug, "/settings"),
    },
    ...hostLinks.map((link): NavItem => ({
      href: link.href,
      label: link.label,
      icon: link.icon ? HOST_ICONS[link.icon] : "settings",
      host: true,
    })),
  ];
}

/** The menu's icon for each icon a host's link can ask for (packages/plugin-api: HOST_LINK_ICONS). */
const HOST_ICONS: Record<HostLinkIcon, IconName> = {
  account: "person",
  billing: "card",
  plan: "layers",
  help: "help",
  support: "lifebuoy",
  docs: "book",
  settings: "settings",
  chart: "trend",
  mail: "mail",
  external: "external",
};

/** The workspace's settings pages, in the order of the Settings page's tabs. */
export function settingsNav(slug: string, role?: MembershipRole): NavItem[] {
  return [
    { href: workspacePath(slug, `/settings/members`), label: "Members", icon: "members" },
    { href: workspacePath(slug, `/settings/integrations`), label: "Integrations", icon: "connect" },
    { href: workspacePath(slug, `/settings/api-keys`), label: "API keys", icon: "code" },
    { href: workspacePath(slug, `/settings/mcp`), label: "MCP", icon: "spark" },
    { href: workspacePath(slug, `/settings/ai`), label: "AI", icon: "spark" },
    { href: workspacePath(slug, `/settings/notifications`), label: "Notifications", icon: "bell" },
    // Owners only: the workspace itself, and deleting it (ADR 0039).
    ...(role === "owner"
      ? [
          {
            href: workspacePath(slug, `/settings/workspace`),
            label: "Workspace",
            icon: "settings",
          } as const,
        ]
      : []),
  ];
}

/** Where Settings opens: its first tab. */
export function settingsHome(slug: string): string {
  return workspacePath(slug, "/settings/members");
}
