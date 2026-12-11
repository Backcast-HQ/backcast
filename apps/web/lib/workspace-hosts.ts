// Workspace subdomains: an optional mode, off unless BACKCAST_WORKSPACE_DOMAIN is set. With it, each
// workspace is served at https://<slug>.<domain>/, mapped onto the /w/<slug> routes by proxy.ts,
// and the shared host (BACKCAST_BASE_URL) keeps sign-in, sign-up, the workspace list, the APIs,
// OAuth callbacks and webhooks. Off, every link stays /w/<slug>/... on the one host.
//
// No server-only import: proxy.ts reads this too. Everything here is pure, given the environment.
import { SLUG_PATTERN } from "./tenancy-names.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface WorkspaceDomain {
  /** The parent domain workspaces are served under, e.g. "backcasthq.com". */
  domain: string;
  /** The shared host's URL (BACKCAST_BASE_URL), e.g. https://app.backcasthq.com. */
  shared: URL;
}

const DOMAIN =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * The workspace domain, or null when the mode is off. Throws when it's set but can't work: the
 * shared host must sit directly under the domain (app.<domain>), so one sign-in serves every
 * workspace's host.
 */
export function workspaceDomain(env: Env = process.env): WorkspaceDomain | null {
  const raw = env.BACKCAST_WORKSPACE_DOMAIN?.trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
  if (!raw) return null;
  if (!DOMAIN.test(raw)) {
    throw new Error(`BACKCAST_WORKSPACE_DOMAIN must be a domain name, such as example.com`);
  }
  const base = env.BACKCAST_BASE_URL;
  if (!base) throw new Error("BACKCAST_BASE_URL must be set with BACKCAST_WORKSPACE_DOMAIN");
  const shared = new URL(base);
  const label = shared.hostname.endsWith(`.${raw}`)
    ? shared.hostname.slice(0, -raw.length - 1)
    : "";
  if (!label || label.includes(".")) {
    throw new Error(
      `BACKCAST_BASE_URL's host must be directly under BACKCAST_WORKSPACE_DOMAIN, such as app.${raw}`,
    );
  }
  return { domain: raw, shared };
}

/**
 * The session cookies' name prefix. With workspace subdomains the cookie is on the parent domain,
 * under a name of its own: a host-only cookie from before the setting was turned on (or after it
 * was turned off) is then ignored, signing people out once, instead of shadowing the shared one
 * and sending them round between the shared host and a workspace's.
 */
export function sessionCookiePrefix(env: Env = process.env): string {
  return workspaceDomain(env) ? "backcast-shared" : "better-auth";
}

/** Loopback addresses, as URL parsing spells them. */
const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|\[::1\])$/;

/**
 * Refuses a built server bound to a loopback address with workspace subdomains on. Next names
 * such a server "localhost" in the proxy but by its address in its own routing, so the proxy's
 * rewrite of a workspace's host looks like an outside URL and the request loops. Binding 0.0.0.0
 * (the Docker image's setting) avoids it, and so does "localhost" itself. Only the standalone
 * server (NODE_ENV=production) binds by HOSTNAME.
 */
export function checkServerHostname(env: Env = process.env): void {
  if (!workspaceDomain(env) || env.NODE_ENV !== "production") return;
  const hostname = env.HOSTNAME?.trim() ?? "";
  const host = URL.parse(`http://${hostname.includes(":") ? `[${hostname}]` : hostname}`)?.hostname;
  if (host && LOOPBACK.test(host)) {
    throw new Error(
      `With BACKCAST_WORKSPACE_DOMAIN set, the web server can't be bound to ${hostname}: ` +
        "set HOSTNAME=0.0.0.0 and keep it private with your firewall or reverse proxy instead.",
    );
  }
}

/** The subdomain label of the shared host ("app" for app.example.com): never a workspace's. */
export function sharedLabel(config: WorkspaceDomain): string {
  return config.shared.hostname.slice(0, -config.domain.length - 1);
}

/**
 * Subdomain labels no workspace may take with workspace subdomains on, on any install. Mail
 * clients, DNS and browsers look these hosts up on their own (mail and name servers, Outlook's
 * autodiscover, Thunderbird's autoconfig, proxy auto-discovery through wpad), so a workspace
 * holding one could catch traffic meant for something else. Names tied to one deployment (docs,
 * status, billing) belong in that deployment's slugPolicy instead.
 */
export const RESERVED_WORKSPACE_LABELS: ReadonlySet<string> = new Set([
  "www",
  "mail",
  "smtp",
  "imap",
  "pop",
  "mx",
  "ns1",
  "ns2",
  "autodiscover",
  "autoconfig",
  "localhost",
  "wpad",
]);

/** https://<slug>.<domain>, with the shared host's scheme and port. */
export function workspaceOrigin(config: WorkspaceDomain, slug: string): string {
  const port = config.shared.port ? `:${config.shared.port}` : "";
  return `${config.shared.protocol}//${slug}.${config.domain}${port}`;
}

export type HostKind =
  | { kind: "shared" }
  | { kind: "workspace"; slug: string }
  /** Under the domain, but no workspace could live there: a malformed or reserved label. */
  | { kind: "none" };

/**
 * What a request's Host header names. Hosts outside the domain (a health check on localhost, an
 * IP) count as the shared host, so the app answers them as it always has.
 */
export function classifyHost(config: WorkspaceDomain, host: string | null): HostKind {
  const name = (host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (name === config.shared.hostname || !name.endsWith(`.${config.domain}`)) {
    return { kind: "shared" };
  }
  const label = name.slice(0, -config.domain.length - 1);
  if (label.includes(".") || !SLUG_PATTERN.test(label) || label === sharedLabel(config)) {
    return { kind: "none" };
  }
  return { kind: "workspace", slug: label };
}

/**
 * Whether `url` is a page on one of this install's hosts: the shared host or a workspace's. The
 * check behind every absolute return target (sign-in's `next`, OAuth's return), so none can send
 * someone off to another site.
 */
export function isOwnOrigin(config: WorkspaceDomain, url: URL): boolean {
  if (url.protocol !== config.shared.protocol || url.port !== config.shared.port) return false;
  if (url.username || url.password) return false;
  return (
    url.hostname === config.shared.hostname || classifyHost(config, url.host).kind === "workspace"
  );
}

/**
 * A path inside a workspace, as its pages link to it: /w/<slug><path>, or with the mode on just
 * <path>, on the workspace's own host. `path` starts with "/" or is empty.
 */
export function workspacePath(slug: string, path = "", env: Env = process.env): string {
  return workspaceDomain(env) ? path || "/" : `/w/${slug}${path}`;
}

/**
 * A link into a workspace from anywhere, the shared host included: with the mode on, an absolute
 * URL on the workspace's host; off, the same /w/<slug><path> as workspacePath.
 */
export function workspaceUrl(slug: string, path = "", env: Env = process.env): string {
  const config = workspaceDomain(env);
  return config ? `${workspaceOrigin(config, slug)}${path || "/"}` : `/w/${slug}${path}`;
}

/**
 * A page on the shared host (the workspace list, say) from anywhere: absolute with the mode on,
 * so a workspace's host can link to it; off, the path itself.
 */
export function sharedUrl(path: string, env: Env = process.env): string {
  const config = workspaceDomain(env);
  return config ? new URL(path, config.shared).toString() : path;
}

/**
 * An absolute URL on the install's public address (BACKCAST_BASE_URL) for a redirect or link the
 * server makes. Never the request's own URL: the standalone server builds that from the address it
 * binds (HOSTNAME=0.0.0.0 in the Docker image), so a browser sent there lands on
 * http://0.0.0.0:3000, signed out. `fallback` is used only when BACKCAST_BASE_URL is unset.
 * An absolute `path` (a workspace's own host) is kept as it is.
 */
export function publicUrl(path: string | URL, fallback: string | URL, env: Env = process.env): URL {
  return new URL(path, env.BACKCAST_BASE_URL || fallback);
}
