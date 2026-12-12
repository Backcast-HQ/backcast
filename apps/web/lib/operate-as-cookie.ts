// The cookie an operate-as session lives in (ADR 0030). No server-only import: proxy.ts reads this
// too. Everything here is pure, given the environment.

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The cookie's name. Over https it has the __Host- prefix, which browsers accept only on a Secure,
 * host-only cookie with Path=/, so no other subdomain can set or overwrite it. Over http (local
 * development) browsers refuse that prefix, so it goes without. Only this one name is ever read:
 * over https an unprefixed cookie, which a sibling host could have set, is ignored.
 */
export function operateAsCookieName(env: Env = process.env): string {
  return secureCookie(env) ? "__Host-backcast-operate-as" : "backcast-operate-as";
}

/** Whether the install is served over https (BACKCAST_BASE_URL), so the cookie is Secure. */
export function secureCookie(env: Env = process.env): boolean {
  return (env.BACKCAST_BASE_URL ?? "").startsWith("https://");
}

/** The operate-as pages: opening a link, and the page after a session ends. */
export const OPERATE_AS_PATH = /^\/operate-as(?:\/|$)/;

/** Clears a cookie whose session is over, then shows that it ended. */
export const OPERATE_AS_CLEAR_PATH = "/operate-as/clear";
