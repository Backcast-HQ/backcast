import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { signInUrl } from "./lib/auth-messages.ts";
import { PATH_HEADER } from "./lib/path-header.ts";

/**
 * An optimistic check, so someone signed out who opens a deep link signs in and comes back to it.
 * It only looks for the session cookie; pages and actions check the session itself (requireUser).
 * It also passes the requested path on, so requireUser can send an expired session back to it.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const path = `${pathname}${search}`;
  if (getSessionCookie(request)) {
    const forwarded = new Headers(request.headers);
    forwarded.set(PATH_HEADER, path);
    return NextResponse.next({ request: { headers: forwarded } });
  }
  return NextResponse.redirect(new URL(signInUrl(path), request.url));
}

export const config = {
  // Everything but the signed-out pages (an invitation link explains itself before sign-in), the APIs (Better Auth at /api, the query API at /v1: they
  // answer for themselves, with API keys or their own errors) and static files, icons included.
  matcher: [
    "/((?!(?:sign-in|sign-up|invite)(?:/|$)|api/|v1/|_next/|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$).*)",
  ],
};
