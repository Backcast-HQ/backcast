import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { signInUrl } from "./lib/auth-messages.ts";
import { PATH_HEADER } from "./lib/path-header.ts";
import { SLUG_PATTERN } from "./lib/tenancy-names.ts";
import {
  classifyHost,
  sessionCookiePrefix,
  workspaceDomain,
  workspaceOrigin,
  type WorkspaceDomain,
} from "./lib/workspace-hosts.ts";

// Pages that answer signed out (an invitation link explains itself before sign-in; a share link's
// page, /r/<token>, needs no account and never sends its token to sign-in, ADR 0020) and the APIs
// (Better Auth at /api, the query API at /v1, the MCP server at /mcp: they answer for themselves,
// with API keys or their own errors). The proxy passes them straight on.
const OPEN = /^\/(?:(?:sign-in|sign-up|invite|mcp|r)(?:\/|$)|api\/|v1\/)/;
// With workspace subdomains, what only the shared host serves: the open paths above, and the
// workspace list's own pages. A workspace's host sends them there.
const SHARED_ONLY = /^\/(?:(?:sign-in|sign-up|invite|r|api|v1|mcp|workspaces)(?:\/|$))/;
const WORKSPACE_PATH = /^\/w\/([^/]+)(\/.*)?$/;

/**
 * An optimistic check, so someone signed out who opens a deep link signs in and comes back to it.
 * It only looks for the session cookie; pages and actions check the session itself (requireUser).
 * It also passes the requested path on, so requireUser can send an expired session back to it.
 *
 * With workspace subdomains on (BACKCAST_WORKSPACE_DOMAIN, lib/workspace-hosts.ts), it also maps
 * <slug>.<domain>/<path> onto /w/<slug>/<path>, and sends each request to the host that serves it.
 */
export function proxy(request: NextRequest) {
  const config = workspaceDomain();
  if (config) {
    const host = classifyHost(config, request.headers.get("host"));
    if (host.kind === "none") return notFound();
    if (host.kind === "workspace") return onWorkspaceHost(request, config, host.slug);
    const moved = toWorkspaceHost(request, config);
    if (moved) return moved;
  }
  const { pathname, search } = request.nextUrl;
  if (OPEN.test(pathname)) return NextResponse.next();
  return signedIn(request, `${pathname}${search}`, null, request.url);
}

/**
 * Lets a request with a session cookie through, telling the page what was asked for; without one,
 * off to sign-in on `signInHost`.
 */
function signedIn(
  request: NextRequest,
  asked: string,
  rewrite: URL | null,
  signInHost: string | URL,
) {
  if (!getSessionCookie(request, { cookiePrefix: sessionCookiePrefix() })) {
    return NextResponse.redirect(new URL(signInUrl(asked), signInHost));
  }
  const forwarded = new Headers(request.headers);
  forwarded.set(PATH_HEADER, asked);
  const init = { request: { headers: forwarded } };
  return rewrite ? NextResponse.rewrite(rewrite, init) : NextResponse.next(init);
}

function onWorkspaceHost(request: NextRequest, config: WorkspaceDomain, slug: string) {
  const { pathname, search } = request.nextUrl;
  // Sign-in, invitations, the APIs and the workspace list live on the shared host. 307 keeps a
  // POST a POST.
  if (SHARED_ONLY.test(pathname)) {
    return NextResponse.redirect(new URL(`${pathname}${search}`, config.shared), 307);
  }
  const moved = toWorkspaceHost(request, config);
  if (moved) return moved;
  const origin = workspaceOrigin(config, slug);
  // A copy of nextUrl keeps the query, and any basePath or locale Next adds.
  const rewrite = request.nextUrl.clone();
  rewrite.pathname = `/w/${slug}${pathname === "/" ? "" : pathname}`;
  // A server action (a POST) can't follow a redirect to another host: let it through, and the
  // action's own requireUser sends the page to sign-in.
  if (request.method !== "GET" && request.method !== "HEAD") {
    const forwarded = new Headers(request.headers);
    forwarded.set(PATH_HEADER, `${origin}${pathname}${search}`);
    return NextResponse.rewrite(rewrite, { request: { headers: forwarded } });
  }
  // Signed out: sign in on the shared host, then come back here. Which slugs are workspaces isn't
  // checked, so this answers the same whether this one exists or not; signed in, a workspace the
  // person isn't in is a 404 either way (requireWorkspace).
  return signedIn(request, `${origin}${pathname}${search}`, rewrite, config.shared);
}

/**
 * A /w/<slug>/... path, on any host: the workspace's own host serves it, without the prefix. People
 * never see /w/<slug> in this mode, and a link to another workspace goes to its host.
 */
function toWorkspaceHost(request: NextRequest, config: WorkspaceDomain) {
  const { pathname, search } = request.nextUrl;
  const match = WORKSPACE_PATH.exec(pathname);
  if (!match) return null;
  const [, slug = "", rest = "/"] = match;
  if (!SLUG_PATTERN.test(slug)) return notFound();
  return NextResponse.redirect(`${workspaceOrigin(config, slug)}${rest}${search}`, 308);
}

/** A plain 404 that says nothing about which workspaces exist. */
function notFound() {
  return new NextResponse("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export const config = {
  // Everything but Next's own files and the icons. Without workspace subdomains, the open paths
  // above pass straight through, as they would unmatched; with them, a workspace's host sends even
  // those to the shared host.
  matcher: ["/((?!_next/|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$).*)"],
};
