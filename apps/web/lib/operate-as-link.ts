// Opening a session's one-use link (ADR 0030): POST /operate-as/<token>/start, from the page the
// link shows. Here so it can be tested without a server.
import { newOperateAsToken, type SystemDatabase } from "@backcast/db";
import { clientAddress, trustedProxyHops } from "./client-address.ts";
import { operateAsCookieName, secureCookie } from "./operate-as-cookie.ts";
import {
  classifyHost,
  workspaceDomain,
  workspaceOrigin,
  workspacePath,
} from "./workspace-hosts.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface OpenLinkDeps {
  system: Pick<SystemDatabase, "operateAs">;
  /** Tells the host a session ended (the one this browser held before). */
  announceEnd: (sessionId: string) => Promise<void>;
  env?: Env;
  now?: () => number;
}

const INVALID = "/operate-as/invalid";

function seeOther(location: string, cookie?: string): Response {
  const headers = new Headers({
    location,
    "cache-control": "no-store",
    "referrer-policy": "same-origin",
  });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/** The value of one cookie in a Cookie header, or undefined. */
function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/**
 * Opens the link and answers with the session's cookie and a redirect to the workspace, or with a
 * redirect to a page saying the link isn't valid. Records the client's address (as
 * BACKCAST_TRUSTED_PROXY_HOPS allows) and browser. Refused, all alike: a request from another
 * origin (CSRF), with workspace subdomains one on any host but the session's workspace's, and a
 * link that's unknown, used, expired, ended or for someone no longer a member.
 */
export async function openOperateAsLink(
  request: Request,
  linkToken: string,
  deps: OpenLinkDeps,
): Promise<Response> {
  const env = deps.env ?? process.env;
  const config = workspaceDomain(env);
  let expected: string;
  let slug: string | undefined;
  if (config) {
    const host = classifyHost(config, request.headers.get("host"));
    if (host.kind !== "workspace") return seeOther(INVALID);
    slug = host.slug;
    expected = workspaceOrigin(config, slug);
  } else {
    const base = env.BACKCAST_BASE_URL;
    if (!base) return seeOther(INVALID);
    expected = new URL(base).origin;
  }
  // The form on the link's own page is the only way in: a cross-site post never starts one. (The
  // page's referrer policy is same-origin, not no-referrer, which would make its Origin "null".)
  if (request.headers.get("origin") !== expected) return seeOther(INVALID);
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return seeOther(INVALID);

  // A fresh secret for the cookie, never one the request brought (session fixation).
  const sessionToken = newOperateAsToken();
  const session = await deps.system.operateAs.redeem(linkToken, sessionToken, slug, {
    ip: clientAddress(
      request.headers.get("x-forwarded-for"),
      trustedProxyHops(env.BACKCAST_TRUSTED_PROXY_HOPS),
    ),
    userAgent: request.headers.get("user-agent"),
  });
  if (!session) return seeOther(INVALID);

  // A session this browser held already ends, now that the new one replaces it: one browser, one
  // session. A link that doesn't open leaves the held one running.
  const name = operateAsCookieName(env);
  const held = cookieValue(request.headers.get("cookie"), name);
  if (held) {
    // The new link is spent already: a failure here mustn't lose its cookie. The held session
    // still dies at its expiry, and the sweep records it.
    try {
      const ended = await deps.system.operateAs.endByToken(held, "ended");
      if (ended) await deps.announceEnd(ended.sessionId);
    } catch (error) {
      console.error("Ending the session this browser held failed:", error);
    }
  }

  const now = deps.now?.() ?? Date.now();
  const maxAge = Math.max(0, Math.floor((session.expiresAt.getTime() - now) / 1000));
  const attributes = [
    `${name}=${sessionToken}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secureCookie(env) ? ["Secure"] : []),
  ];
  return seeOther(workspacePath(session.workspaceSlug, "", env), attributes.join("; "));
}
