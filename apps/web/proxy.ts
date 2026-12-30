import {
  SIGNUP_SOURCE_COOKIE,
  SIGNUP_SOURCE_COOKIE_SECONDS,
  signupSourceCookieValue,
  signupSourceFromParams,
} from "@backcast/core/signup-source";
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { signInUrl } from "./lib/auth-messages.ts";
import { clientAddress, trustedProxyHops } from "./lib/client-address.ts";
import { OPERATE_AS_PATH, operateAsCookieName } from "./lib/operate-as-cookie.ts";
import { PATH_HEADER } from "./lib/path-header.ts";
import { customHosts, type CustomHost } from "./lib/custom-host.ts";
import {
  HANDOFF_ENTER_PATH,
  HANDOFF_FINISH_PATH,
  HANDOFF_PATH,
  HANDOFF_STATE_SECONDS,
  handoffCookieName,
  handoffStartUrl,
  handoffState,
} from "./lib/handoff-paths.ts";
import { targetAgrees } from "./lib/request-target.ts";
import { contentSecurityPolicy, NONCE_HEADER, newNonce } from "./lib/security-headers.ts";
import { workspaceSessionCookieName } from "./lib/workspace-session-cookie.ts";
import { ssoOn } from "./lib/sso-on.ts";
import { SLUG_PATTERN } from "./lib/tenancy-names.ts";
import { Throttle } from "./lib/throttle.ts";
import {
  classifyHost,
  publicUrl,
  sessionCookiePrefix,
  workspaceDomain,
  workspaceOrigin,
  type WorkspaceDomain,
} from "./lib/workspace-hosts.ts";

// Pages that answer signed out (an invitation link explains itself before sign-in; a share link's
// page, /r/<token>, needs no account and never sends its token to sign-in, ADR 0020) and the APIs
// (Better Auth at /api, the query API at /v1, the MCP server at /mcp: they answer for themselves,
// with API keys or their own errors). The proxy passes them straight on.
const OPEN =
  /^\/(?:(?:sign-in|sign-up|forgot-password|reset-password|confirm-address|invite|mcp|r|unsubscribe)(?:\/|$)|api\/|v1\/)/;
// With workspace subdomains, what only the shared host serves: the open paths above, and the
// workspace list's own pages. A workspace's host sends them there.
const SHARED_ONLY =
  /^\/(?:(?:sign-in|sign-up|forgot-password|reset-password|confirm-address|account|invite|r|unsubscribe|api|v1|mcp|workspaces)(?:\/|$))/;
// The assistant's API, which a workspace's pages call from the browser. Its own host answers it: a
// call sent on to the shared host comes from another site, and is refused.
const ASSISTANT = /^\/api\/assistant(?:\/|$)/;
// What an email about signing in opens (ADR 0065).
const EMAILED_LINK = /^\/(?:reset-password|confirm-address|sign-in\/account\/link)(?:\/|$)/;
// Asking for one, and a Google or Microsoft sign-in that has to wait: no secret in their address.
const SIGN_IN_STEP = /^\/(?:forgot-password|sign-in\/account)(?:\/|$)/;
const WORKSPACE_PATH = /^\/w\/([^/]+)(\/.*)?$/;
const SHARED_PAGE = /^\/r(?:\/|$)/;
// An unsubscribe link's page and the address its button and mail programs post to (ADR 0059).
const UNSUBSCRIBE = /^(?:\/api)?\/unsubscribe\/([^/]*)/;
// Asking a workspace's identity provider, its answer, what it's set up from, and what's said when its
// word isn't enough (ADR 0064).
const SSO_PATH = /^\/auth\/sso\/(?:start|acs|metadata|refused)(?:\/|$)/;
// Answered on every host whatever a plugin says of it: a load balancer's check mustn't fail because
// a plugin did.
const HEALTH = "/api/health";
// A brand's logo, on a share link (/r/<token>/logo) or the team's (.../b/<id>/logo/<sha256>), and
// the logo of a host's frame (.../frame-logo): it
// sends a stricter policy of its own (lib/logo-response.ts).
const OWN_POLICY = /\/(?:frame-)?logo(?:\/[0-9a-f]{64})?$/;

// A share link's page (ADR 0020) answers anyone, so each address may open so many a minute: enough
// to read a report and change its month, too few to try tokens. Without a trusted proxy to say who's
// asking (BACKCAST_TRUSTED_PROXY_HOPS), each link gets that allowance instead, so one busy client
// can't shut out the readers of other links, and every request together is capped well above it.
// Counted in this process's memory.
const perAddress = new Throttle({ limit: 60, windowMs: 60_000 });
const perLink = new Throttle({ limit: 60, windowMs: 60_000 });
const unknownAddress = new Throttle({ limit: 6000, windowMs: 60_000 });
// The brand's logo comes with every view of the page (ADR 0029), so it has an allowance of its own,
// as large: a reader's views aren't halved, and guessing tokens through it is held to the same rate.
const logoThrottles = {
  perAddress: new Throttle({ limit: 60, windowMs: 60_000 }),
  perLink: new Throttle({ limit: 60, windowMs: 60_000 }),
  unknownAddress: new Throttle({ limit: 6000, windowMs: 60_000 }),
};
// Unsubscribing (ADR 0059) is held apart from both, and looser per address: a mail provider posts
// for all its users from a few addresses, and refusing an opt-out is worse than counting one.
const unsubscribeThrottles = {
  perAddress: new Throttle({ limit: 600, windowMs: 60_000 }),
  perLink: new Throttle({ limit: 60, windowMs: 60_000 }),
  unknownAddress: new Throttle({ limit: 6000, windowMs: 60_000 }),
};
const pageThrottles = { perAddress, perLink, unknownAddress };

/**
 * A share link's page, or an unsubscribe link's: rate limited, never cached, never indexed, and
 * never naming itself to the next site, since its URL is the token.
 */
function sharedPage(request: NextRequest, forwarded: Headers) {
  const address = clientAddress(request.headers.get("x-forwarded-for"), trustedProxyHops());
  // The link's id, never its secret: the first segment's first 16 characters.
  const unsubscribing = UNSUBSCRIBE.exec(request.nextUrl.pathname);
  const link = unsubscribing?.[1]?.slice(0, 16) ?? request.nextUrl.pathname.slice(3, 19);
  const throttles = unsubscribing
    ? unsubscribeThrottles
    : /^\/r\/[^/]+\/(?:frame-)?logo$/.test(request.nextUrl.pathname)
      ? logoThrottles
      : pageThrottles;
  const wait = address
    ? throttles.perAddress.hit(address)
    : Math.max(throttles.unknownAddress.hit("all"), throttles.perLink.hit(link));
  const res =
    wait > 0
      ? new NextResponse("Too many requests. Try again in a minute.", {
          status: 429,
          headers: { "content-type": "text/plain; charset=utf-8", "retry-after": String(wait) },
        })
      : NextResponse.next({ request: { headers: forwarded } });
  res.headers.set("cache-control", "private, no-store");
  res.headers.set("referrer-policy", "no-referrer");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

/**
 * The sign-up page: when its URL carries UTM parameters, they're kept in a short-lived cookie, so
 * the account remembers where its sign-up came from (users.signup_source) whether it's made with a
 * password or through Google's or Microsoft's round trip. @backcast/auth reads the cookie as the
 * account is made, and clears it. First touch: a cookie already set is left as it is.
 */
function signUpPage(request: NextRequest, forwarded: Headers) {
  const res = NextResponse.next({ request: { headers: forwarded } });
  // Visits only: the form's own post goes to this URL too, and a cookie set on it would reach
  // neither this sign-up nor anything but the next one.
  if (request.method !== "GET" || request.cookies.has(SIGNUP_SOURCE_COOKIE)) return res;
  const source = signupSourceFromParams(request.nextUrl.searchParams);
  if (!source) return res;
  res.cookies.set(SIGNUP_SOURCE_COOKIE, signupSourceCookieValue(source), {
    path: "/",
    maxAge: SIGNUP_SOURCE_COOKIE_SECONDS,
    httpOnly: true,
    // Lax, so it comes back on the provider's redirect to the callback.
    sameSite: "lax",
    // As the session cookie is: Secure when the app's public address is https.
    secure: servedOverHttps(request),
  });
  return res;
}

/**
 * An optimistic check, so someone signed out who opens a deep link signs in and comes back to it.
 * It only looks for the session cookie; pages and actions check the session itself (requireUser).
 * It also passes the requested path on, so requireUser can send an expired session back to it.
 *
 * With workspace subdomains on (BACKCAST_WORKSPACE_DOMAIN, lib/workspace-hosts.ts), it also maps
 * <slug>.<domain>/<path> onto /w/<slug>/<path>, and sends each request to the host that serves it.
 *
 * On a custom domain a plugin says is a workspace's (ADR 0063), it serves that workspace and nothing
 * else (onCustomHost). When whose it is can't be told, the request is refused: taken for any other
 * host, it would get the shared site's pages, sign-in form and all, on a domain someone else runs.
 *
 * Every answer carries the Content-Security-Policy, with its own nonce (lib/security-headers.ts).
 */
export function proxy(request: NextRequest): NextResponse | Promise<NextResponse> {
  if (!targetAgrees(new URL(request.url), request.headers.get("host"))) return misdirected();
  // An action its page doesn't have, which Next posts again to this server's own address. There it
  // would pass for one on the shared host, so it has to show it came in on that. The refusal is empty:
  // Next drops a body half read, which would be logged as an error.
  if (request.headers.has("x-action-forwarded") && request.headers.get(ON_SHARED) !== onShared()) {
    return new NextResponse(null, { status: 421, headers: { "cache-control": "no-store" } });
  }
  const hosts = customHosts();
  if (!hosts || request.nextUrl.pathname === HEALTH) return respond(request, null);
  // Only the Host header says where a request is: never X-Forwarded-Host, which a client can send.
  return hosts.match(request.headers.get("host")).then((at) => respond(request, at), unavailable);
}

/**
 * On every request this sees on the shared host, and taken off any other: a workspace's own host or
 * custom domain. Next copies it when it posts an action again, the only time it's read. Its value is
 * this process's secret, so a client can't send it, not even to a path this never sees (`matcher`).
 */
const ON_SHARED = "x-backcast-on-shared";
const SECRET = Symbol.for("backcast.on-shared");
/** The same for every copy of this module: Next may load it more than once. */
function onShared(): string {
  const held = globalThis as { [SECRET]?: string };
  return (held[SECRET] ??= newNonce());
}

/** A request's answer, on the custom domain `at` or, with null, on any other host. */
function respond(request: NextRequest, at: CustomHost | null): NextResponse {
  // Next reads the nonce from the request's policy and marks its own scripts with it; the root
  // layout reads it from x-nonce to mark the theme script.
  const nonce = newNonce();
  const policy = contentSecurityPolicy({
    nonce,
    dev: process.env.NODE_ENV === "development",
    // A custom domain is public: https holds there, printed or not.
    https: servedOverHttps(request) && (at !== null || !printedInside(request)),
    // On a custom domain too: connecting a platform leaves from it through the shared host.
    sharedOrigin: at ? sharedHost(request).origin : workspaceDomain()?.shared.origin,
  });
  const forwarded = new Headers(request.headers);
  forwarded.set("content-security-policy", policy);
  forwarded.set(NONCE_HEADER, nonce);
  const config = workspaceDomain();
  const kind = config && classifyHost(config, request.headers.get("host")).kind;
  if (at || kind === "workspace") forwarded.delete(ON_SHARED);
  else forwarded.set(ON_SHARED, onShared());
  const res = at ? onCustomHost(request, forwarded, at) : route(request, forwarded);
  // A policy set here replaces the route's own, so a brand's logo keeps its stricter one.
  if (!OWN_POLICY.test(request.nextUrl.pathname)) {
    res.headers.set("content-security-policy", policy);
  }
  return res;
}

/** The install's own address, where sign-in, the APIs and connecting a platform are. */
function sharedHost(request: NextRequest): URL {
  return publicUrl("/", request.url);
}

/** Whether the app's public address is https, as the session cookie's Secure flag decides. */
function servedOverHttps(request: NextRequest): boolean {
  return (process.env.BACKCAST_BASE_URL ?? request.url).startsWith("https://");
}

/**
 * A share page a renderer prints from inside the host's own network (`/r/<token>?print=1` on, say,
 * http://web:3000; ADR 0059). There the page's scripts and styles are on plain http, and asking the
 * browser to upgrade them to https would leave it blank. Only for that page, and only on a host
 * other than the public one, where https still holds. The Host header is the requester's to set,
 * but it changes only their own answer, and the page loads nothing from another origin.
 */
function printedInside(request: NextRequest): boolean {
  if (!SHARED_PAGE.test(request.nextUrl.pathname)) return false;
  if (request.nextUrl.searchParams.get("print") !== "1") return false;
  const publicHost = URL.parse(process.env.BACKCAST_BASE_URL ?? "")?.host;
  const host = request.headers.get("host")?.toLowerCase();
  return publicHost !== undefined && host !== undefined && host !== publicHost;
}

/** Where a request goes. `forwarded` is the request's headers with the policy and its nonce. */
function route(request: NextRequest, forwarded: Headers) {
  const config = workspaceDomain();
  const host = config ? classifyHost(config, request.headers.get("host")) : null;
  if (host?.kind === "none") return notFound();
  // A session's link and the page after it ends (ADR 0030) answer on any host this app serves,
  // signed in or not: the link's own checks say whether it's the right one.
  if (OPERATE_AS_PATH.test(request.nextUrl.pathname)) return operateAsPage(forwarded);
  if (config && host) {
    if (host.kind === "workspace") return onWorkspaceHost(request, forwarded, config, host.slug);
    const moved = toWorkspaceHost(request, config);
    if (moved) return moved;
  }
  const { pathname, search } = request.nextUrl;
  // Coming back from an identity provider (ADR 0064): its post brings no cookies, and nor may the
  // browser have any yet.
  if (ssoOn()) {
    if (pathname === HANDOFF_PATH || pathname === HANDOFF_FINISH_PATH)
      return operateAsPage(forwarded);
    if (SSO_PATH.test(pathname)) return NextResponse.next({ request: { headers: forwarded } });
  }
  if (SHARED_PAGE.test(pathname) || UNSUBSCRIBE.test(pathname))
    return sharedPage(request, forwarded);
  if (pathname === "/sign-up") return signUpPage(request, forwarded);
  if (EMAILED_LINK.test(pathname)) return emailedLinkPage(forwarded);
  if (SIGN_IN_STEP.test(pathname)) return operateAsPage(forwarded);
  if (OPEN.test(pathname)) return NextResponse.next({ request: { headers: forwarded } });
  return signedIn(request, forwarded, `${pathname}${search}`, null, publicUrl("/", request.url));
}

/**
 * Lets a request with a session cookie through, telling the page what was asked for; without one,
 * off to sign-in on `signInHost`.
 */
function signedIn(
  request: NextRequest,
  forwardedHeaders: Headers,
  asked: string,
  rewrite: URL | null,
  signInHost: string | URL,
) {
  const signedInCookie =
    getSessionCookie(request, { cookiePrefix: sessionCookiePrefix() }) ||
    (ssoOn() && request.cookies.has(workspaceSessionCookieName())) ||
    request.cookies.has(operateAsCookieName());
  if (!signedInCookie) {
    return NextResponse.redirect(new URL(signInUrl(asked), signInHost));
  }
  const forwarded = new Headers(forwardedHeaders);
  forwarded.set(PATH_HEADER, asked);
  const init = { request: { headers: forwarded } };
  return rewrite ? NextResponse.rewrite(rewrite, init) : NextResponse.next(init);
}

function onWorkspaceHost(
  request: NextRequest,
  forwardedHeaders: Headers,
  config: WorkspaceDomain,
  slug: string,
) {
  const { pathname, search } = request.nextUrl;
  if (ASSISTANT.test(pathname)) {
    return NextResponse.next({ request: { headers: forwardedHeaders } });
  }
  // Sign-in, invitations, the other APIs and the workspace list live on the shared host. 307 keeps
  // a POST a POST.
  if (SHARED_ONLY.test(pathname)) {
    return NextResponse.redirect(new URL(`${pathname}${search}`, config.shared), 307);
  }
  const moved = toWorkspaceHost(request, config);
  if (moved) return moved;
  const origin = workspaceOrigin(config, slug);
  if (ssoOn()) {
    // A provider's sign-in going on from the shared host (ADR 0064).
    if (pathname === HANDOFF_PATH || pathname === HANDOFF_FINISH_PATH) {
      return operateAsPage(forwardedHeaders);
    }
    if (pathname === HANDOFF_ENTER_PATH) {
      const host = new URL(origin).hostname;
      return leaveToSignIn(request, { host }, request.nextUrl.searchParams.get("next") ?? "/");
    }
    if (SSO_PATH.test(pathname)) {
      return NextResponse.redirect(new URL(`${pathname}${search}`, config.shared), 307);
    }
  }
  // A copy of nextUrl keeps the query, and any basePath or locale Next adds.
  const rewrite = request.nextUrl.clone();
  rewrite.pathname = `/w/${slug}${pathname === "/" ? "" : pathname}`;
  // A server action (a POST) can't follow a redirect to another host: let it through, and the
  // action's own requireUser sends the page to sign-in.
  if (request.method !== "GET" && request.method !== "HEAD") {
    const forwarded = new Headers(forwardedHeaders);
    forwarded.set(PATH_HEADER, `${origin}${pathname}${search}`);
    return NextResponse.rewrite(rewrite, { request: { headers: forwarded } });
  }
  // Signed out: sign in on the shared host, then come back here. Which slugs are workspaces isn't
  // checked, so this answers the same whether this one exists or not; signed in, a workspace the
  // person isn't in is a 404 either way (requireWorkspace).
  return signedIn(
    request,
    forwardedHeaders,
    `${origin}${pathname}${search}`,
    rewrite,
    config.shared,
  );
}

/**
 * A request on a workspace's custom domain (ADR 0063). It serves that workspace: its share links (the
 * page checks whose a link is), and its pages to someone signed in there. Another workspace's pages
 * don't exist here, and neither does a staff session (ADR 0030): whoever runs the domain could take
 * it. What belongs to the shared host goes there.
 *
 * With workspace subdomains the pages have no /w/<slug>, as on the workspace's own host; without
 * them they keep it, as everywhere else on that install.
 */
function onCustomHost(request: NextRequest, forwardedHeaders: Headers, at: CustomHost) {
  const { pathname, search } = request.nextUrl;
  // The workspace's share links, and the unsubscribe links of its email: each page checks whose it is.
  if (SHARED_PAGE.test(pathname) || UNSUBSCRIBE.test(pathname)) {
    return sharedPage(request, forwardedHeaders);
  }
  if (OPERATE_AS_PATH.test(pathname)) return notFound();
  if (ASSISTANT.test(pathname))
    return NextResponse.next({ request: { headers: forwardedHeaders } });
  // Coming back signed in: the page the token comes to, and its form.
  if (pathname === HANDOFF_PATH || pathname === HANDOFF_FINISH_PATH) {
    return operateAsPage(forwardedHeaders);
  }
  const reads = request.method === "GET" || request.method === "HEAD";
  if (pathname === "/sign-in" && reads) {
    return leaveToSignIn(request, at, request.nextUrl.searchParams.get("next") ?? "/");
  }
  const shared = sharedHost(request);
  if (SHARED_ONLY.test(pathname) || (ssoOn() && SSO_PATH.test(pathname))) {
    const to = new URL(`${pathname}${search}`, shared);
    // Connecting a platform comes back to the domain it began on.
    if (pathname.startsWith("/api/connect/start/")) to.searchParams.set("from", at.host);
    return NextResponse.redirect(to, 307);
  }
  const prefixed = WORKSPACE_PATH.exec(pathname);
  if (prefixed && prefixed[1] !== at.slug) return notFound();
  const rest = prefixed ? (prefixed[2] ?? "/") : pathname;
  const home = `/w/${at.slug}${rest === "/" ? "" : rest}`;
  // The one form of the address this install uses, so its links and menu match it.
  const own = workspaceDomain() ? rest : home;
  if (reads && pathname !== own) {
    return NextResponse.redirect(`${at.origin}${own}${search}`, 307);
  }
  const forwarded = new Headers(forwardedHeaders);
  forwarded.set(PATH_HEADER, `${own}${search}`);
  // Only a session made for this domain opens anything here: no other cookie is looked at. An
  // action (a POST) can't follow a redirect, so its own requireUser answers.
  if (reads && !request.cookies.has(workspaceSessionCookieName())) {
    return leaveToSignIn(request, at, `${own}${search}`);
  }
  const rewrite = request.nextUrl.clone();
  rewrite.pathname = home;
  const init = { request: { headers: forwarded } };
  return pathname === home ? NextResponse.next(init) : NextResponse.rewrite(rewrite, init);
}

/**
 * Off to the shared host for a sign-in, from a custom domain (ADR 0063) or, after a provider's (ADR
 * 0064), the workspace's own host. A state cookie on this host
 * says which browser asked, so what comes back works in no other; only the state's hash leaves.
 */
function leaveToSignIn(request: NextRequest, at: Pick<CustomHost, "host">, next: string) {
  const cookie = handoffCookieName();
  const state = handoffState(request.cookies.get(cookie)?.value);
  const res = NextResponse.redirect(handoffStartUrl(sharedHost(request), at.host, state, next));
  res.cookies.set(cookie, state, {
    path: "/",
    maxAge: HANDOFF_STATE_SECONDS,
    httpOnly: true,
    // Lax: the form that ends this is on this host, so it comes along.
    sameSite: "lax",
    secure: servedOverHttps(request),
  });
  res.headers.set("cache-control", "no-store");
  return res;
}

/** Its request line names one host and its Host header another: nobody's page (RFC 9110, 421). */
function misdirected() {
  return new NextResponse("Misdirected request", {
    status: 421,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Whose domain this is couldn't be told: nobody's page, and worth trying again soon. */
function unavailable() {
  return new NextResponse("This address can't be checked right now. Try again in a minute.", {
    status: 503,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "30",
    },
  });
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

/**
 * A session's link page, a sign-in coming back to a custom domain, and a step of signing in that a
 * form without JavaScript can take (ADR 0065): never cached, never indexed,
 * never naming itself to another site. Its referrer policy is same-origin, not no-referrer, so its form's post still carries its Origin.
 */
function operateAsPage(forwarded: Headers) {
  const res = NextResponse.next({ request: { headers: forwarded } });
  res.headers.set("cache-control", "private, no-store");
  res.headers.set("referrer-policy", "same-origin");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

/**
 * A page an emailed link opens (ADR 0065): never cached, never indexed, and never naming itself to any
 * site. The link's secret is in its fragment, which isn't in the address any server or referrer gets.
 * With `no-referrer` a form posted by the browser itself says its Origin is "null", and is refused: these
 * pages need JavaScript anyway, to read the fragment.
 */
function emailedLinkPage(forwarded: Headers) {
  const res = NextResponse.next({ request: { headers: forwarded } });
  res.headers.set("cache-control", "private, no-store");
  res.headers.set("referrer-policy", "no-referrer");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

/** A plain 404 that says nothing about which workspaces exist. */
function notFound() {
  return new NextResponse("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export const config = {
  // Everything but Next's own files, the icons and the map outlines (public, on every host, and
  // drawn on share pages too). Without workspace subdomains, the open paths above pass straight
  // through, as they would unmatched; with them, a workspace's host sends even those to the shared
  // host.
  matcher: ["/((?!_next/|geo/|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$).*)"],
};
