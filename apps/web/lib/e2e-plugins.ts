// A stand-in host plugin for the browser checks, so they can see what a host adds to a page. Only
// with BACKCAST_E2E_HOST_LINKS=on and outside production, as lib/clock.ts pins time; and only in
// workspaces whose address starts "e2e-hostlinks-" or "e2e-scopes-", so every other spec sees the core alone.
import { definePlugin, type BackcastPlugin, type HostLink } from "@backcast/plugin-api";

/** Where the stand-in host adds its links. */
export const E2E_HOST_LINKS_PREFIX = "e2e-hostlinks-";

/** Where the stand-in host offers brand scopes and the client role (ADR 0060). */
export const E2E_SCOPES_PREFIX = "e2e-scopes-";

/** The stand-in host's links: two with icons, one without, and one with an icon it doesn't know. */
export const E2E_HOST_LINKS = [
  { label: "Billing", href: "https://host.example/billing", icon: "billing" },
  { label: "Help center", href: "/help", icon: "help" },
  { label: "Account", href: "/account" },
  { label: "Status", href: "https://status.host.example/", icon: "rocket" },
] as unknown as readonly HostLink[];

/** The stand-in plugins: none unless the browser checks asked for them. */
export function e2ePlugins(
  env: Record<string, string | undefined> = process.env,
): BackcastPlugin[] {
  if (env.BACKCAST_E2E_HOST_LINKS !== "on" || env.NODE_ENV === "production") return [];
  return [
    definePlugin({
      name: "@backcast/e2e-host",
      services: {
        workspaceLinks: (workspace) =>
          workspace.slug.startsWith(E2E_HOST_LINKS_PREFIX) ? E2E_HOST_LINKS : [],
        memberScopes: (workspace) => workspace.slug.startsWith(E2E_SCOPES_PREFIX),
      },
    }),
  ];
}
