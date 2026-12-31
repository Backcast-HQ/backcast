// A stand-in host plugin for the browser checks, so they can see what a host adds to a page. Only
// with BACKCAST_E2E_HOST_LINKS=on and outside production, as lib/clock.ts pins time; and only in
// workspaces whose address starts "e2e-hostlinks-" or "e2e-scopes-", so every other spec sees the core alone.
import {
  definePlugin,
  type BackcastPlugin,
  type HostCustomHost,
  type HostLink,
  type HostServices,
} from "@backcast/plugin-api";

/** Where the stand-in host adds its links. */
export const E2E_HOST_LINKS_PREFIX = "e2e-hostlinks-";

/** Where the stand-in host offers brand scopes and the client role (ADR 0060). */
export const E2E_SCOPES_PREFIX = "e2e-scopes-";

/** Where the stand-in host puts its own frame on share links and what clients see (ADR 0063). */
export const E2E_FRAME_PREFIX = "e2e-frame-";

/** A 96 by 32 plum lozenge, as a host's logo. */
const E2E_LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAAAgCAYAAADtwH1UAAAAoElEQVR42u3asRGAMAwEwS+HoSKqoP8MKiB+2WygAnw3HlvS5z6vQ/UqGxziIaAD/asIKEBfVkY2hL6UjGwOfbyM/Aj6SBn5KfQxMgJ6V0ZA78oI6F0ZAb0rI6B3ZQT0royA3pUR0LsyAnhXiBsw6AZ4A4a9AWQM+gWRMagPIGNQJ2wWZBpqGmofYCNmI2YnLBUhFSEXJBknGScbKh29Vr0l6qqBDYkpTwAAAABJRU5ErkJggg==";

export const E2E_FRAME = {
  name: "Example Agency",
  logoUrl: E2E_LOGO,
  footer: "Prepared by Example Agency. Questions? Ask <b>your team</b>.",
  poweredBy: false,
};

/** The stand-in host's links: two with icons, one without, and one with an icon it doesn't know. */
export const E2E_HOST_LINKS = [
  { label: "Billing", href: "https://host.example/billing", icon: "billing" },
  { label: "Help center", href: "/help", icon: "help" },
  { label: "Account", href: "/account" },
  { label: "Status", href: "https://status.host.example/", icon: "rocket" },
] as unknown as readonly HostLink[];

/**
 * The custom domains the stand-in host serves (ADR 0063), from BACKCAST_E2E_CUSTOM_HOSTS:
 * "reports.agency.test=<workspace id>,..." . On the shared host's scheme and port.
 */
export function e2eCustomHosts(
  env: Record<string, string | undefined> = process.env,
): Map<string, HostCustomHost> {
  const base = new URL(env.BACKCAST_BASE_URL ?? "http://localhost:3000");
  const port = base.port ? `:${base.port}` : "";
  return new Map(
    (env.BACKCAST_E2E_CUSTOM_HOSTS ?? "")
      .split(",")
      .map((pair) => pair.split("="))
      .flatMap(([host, workspaceId]) =>
        host && workspaceId
          ? [[host, { workspaceId, origin: `${base.protocol}//${host}${port}` }] as const]
          : [],
      ),
  );
}

/** The workspace whose members must come through that provider. */
export const E2E_SSO_SLUG = "e2e-sso-customer";

/**
 * The identity provider the stand-in host sends one domain's addresses to (ADR 0064), from
 * BACKCAST_E2E_SSO: "customer.test=<provider id>=<workspace id>". The browser check saves it.
 */
export function e2eSso(
  env: Record<string, string | undefined> = process.env,
): NonNullable<HostServices["sso"]> | undefined {
  const [domain, providerId, workspaceId] = (env.BACKCAST_E2E_SSO ?? "").split("=");
  if (!domain || !providerId || !workspaceId) return undefined;
  return {
    providerFor: (email) => (email.endsWith(`@${domain}`) ? { providerId, workspaceId } : null),
  };
}

/** The stand-in plugins: none unless the browser checks asked for them. */
export function e2ePlugins(
  env: Record<string, string | undefined> = process.env,
): BackcastPlugin[] {
  if (env.BACKCAST_E2E_HOST_LINKS !== "on" || env.NODE_ENV === "production") return [];
  const domains = e2eCustomHosts(env);
  const sso = e2eSso(env);
  return [
    definePlugin({
      name: "@backcast/e2e-host",
      services: {
        workspaceLinks: (workspace) =>
          workspace.slug.startsWith(E2E_HOST_LINKS_PREFIX) || workspace.slug === E2E_SSO_SLUG
            ? E2E_HOST_LINKS
            : [],
        // It fails for one, to see what's said.
        feedback: (workspace, { role }, context) => {
          if (workspace.slug.includes("nofeedback")) throw new Error("no feedback here");
          const query = new URLSearchParams({ workspace: workspace.slug, role, ...context });
          return {
            href: `${env.BACKCAST_BASE_URL ?? "http://localhost:3000"}/geo/feedback?${query.toString()}`,
          };
        },
        memberScopes: (workspace) =>
          workspace.slug.startsWith(E2E_SCOPES_PREFIX) ||
          workspace.slug.startsWith(E2E_FRAME_PREFIX),
        // Its workspace asks for it too, of everyone but owners.
        ...(sso ? { sso, requireSso: (workspace) => workspace.slug === E2E_SSO_SLUG } : {}),
        ...(domains.size > 0 ? { customHost: (host) => domains.get(host) ?? null } : {}),
        frame: (workspace) => (workspace.slug.startsWith(E2E_FRAME_PREFIX) ? E2E_FRAME : null),
      },
    }),
  ];
}
