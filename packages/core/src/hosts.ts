// Where a workspace lives, given the environment: the install's address (BACKCAST_BASE_URL) and,
// with workspace subdomains, BACKCAST_WORKSPACE_DOMAIN. Pure and the same in every process, so the
// web app, its proxy and the worker build a workspace's links alike. Kept out of the root entry
// point: `@backcast/core/hosts`.

type Env = Readonly<Record<string, string | undefined>>;

export interface WorkspaceDomain {
  /** The parent domain workspaces are served under, e.g. "example.com". */
  domain: string;
  /** The shared host's URL (BACKCAST_BASE_URL), e.g. https://app.example.com. */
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
    .replace(/^\.+|(?<!\.)\.+$/g, "");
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

/** https://<slug>.<domain>, with the shared host's scheme and port. */
export function workspaceOrigin(config: WorkspaceDomain, slug: string): string {
  const port = config.shared.port ? `:${config.shared.port}` : "";
  return `${config.shared.protocol}//${slug}.${config.domain}${port}`;
}

/** Hosts a session's link may be sent to over plain http: this machine only. */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/;

/**
 * The origin a workspace's sessions as a member (ADR 0030) are on: its own host with workspace
 * subdomains, the install's address without. Throws when there's none to build one on, or when
 * it's plain http anywhere but this machine: a session's cookie never travels unencrypted.
 */
export function operateAsOrigin(slug: string, env: Env = process.env): string {
  const config = workspaceDomain(env);
  const base = config ? workspaceOrigin(config, slug) : env.BACKCAST_BASE_URL;
  if (!base) throw new Error("BACKCAST_BASE_URL must be set to start a session as a member");
  const url = new URL(base);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.test(url.hostname))) {
    throw new Error("Sessions as a member need https (plain http works on localhost only)");
  }
  return url.origin;
}

/** The absolute URL of a session's link token, on the workspace's own host. */
export function operateAsUrl(slug: string, token: string, env: Env = process.env): string {
  return new URL(`/operate-as/${token}`, operateAsOrigin(slug, env)).toString();
}
