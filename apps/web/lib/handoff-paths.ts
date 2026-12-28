// The way to a sign-in on a workspace's custom domain (ADR 0063), as addresses and a cookie. The
// browser leaves the domain with the hash of a state only it holds, signs in on the shared host, and
// comes back with a one-use token in the address's fragment, which no server is ever sent.
//
// No server-only import: proxy.ts reads this too.
import { createHash, randomBytes } from "node:crypto";
import { secureCookie } from "./operate-as-cookie.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** On the shared host: makes the token for someone signed in there, and sends them back. */
export const HANDOFF_START_PATH = "/auth/start";
/** On the shared host: said to someone signed in who isn't in that workspace. */
export const HANDOFF_REFUSED_PATH = "/auth/refused";
/** On the custom domain: takes the token from the fragment and posts it to the next. */
export const HANDOFF_PATH = "/auth/handoff";
export const HANDOFF_FINISH_PATH = "/auth/handoff/finish";
/** On a workspace's own host, where /sign-in is the shared host's: sets the state and leaves. */
export const HANDOFF_ENTER_PATH = "/auth/enter";

/** On the shared host: said when a provider's word isn't enough (ADR 0064). */
export const SSO_REFUSED_PATH = "/auth/sso/refused";
/** On the shared host: off to a workspace's identity provider. */
export const SSO_START_PATH = "/auth/sso/start";

/** How long the state lasts: long enough to sign in, or to make a password and confirm an address. */
export const HANDOFF_STATE_SECONDS = 600;

const STATE = /^[A-Za-z0-9_-]{43}$/;
const STATE_HASH = /^[0-9a-f]{64}$/;

/**
 * The handoff page's address when what's next is on another host (`next` is /auth/start here). A form
 * on this page got the person this far, and the Content-Security-Policy holds a form to the hosts it
 * may reach through every redirect after it, so the page goes on itself (handoff-form.tsx).
 */
export const onwardUrl = (next: string): string =>
  `${HANDOFF_PATH}?${new URLSearchParams({ on: next }).toString()}`;

/** Where that page may go on to: /auth/start on this host, which checks the rest. */
export const isOnward = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(`${HANDOFF_START_PATH}?`);

/** The state's cookie, with the __Host- prefix over https so no sibling of the domain can set it. */
export function handoffCookieName(env: Env = process.env): string {
  return secureCookie(env) ? "__Host-backcast-handoff" : "backcast-handoff";
}

/** The state this browser holds already, so a sign-in begun in another tab still works, or a new one. */
export function handoffState(held: string | undefined): string {
  return held && STATE.test(held) ? held : randomBytes(32).toString("base64url");
}

export const isStateHash = (value: unknown): value is string =>
  typeof value === "string" && STATE_HASH.test(value);

/**
 * Where to go once signed in: a path on the domain and nothing else, whatever was asked. Not the
 * pages of signing in themselves, which would only go round again.
 */
export function returnPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
  return /^\/(?:auth|sign-in|sign-up)(?:[/?#]|$)/.test(value) ? "/" : value;
}

/**
 * The shared host's address that begins a sign-in to `host`, for a page or action there: a route
 * that can set the state cookie takes it from here (startHandoff). Always the full address of
 * another host, never the domain's own /sign-in: asked for a path, Next's client and server follow
 * it themselves, and would show the shared host's page under the domain's address.
 */
export function leaveUrl(shared: string | URL, host: string, next: string): string {
  const url = new URL(HANDOFF_START_PATH, shared);
  url.searchParams.set("host", host);
  url.searchParams.set("next", returnPath(next));
  return url.href;
}

/** The shared host's address that signs the browser holding `state` in to `host`. */
export function handoffStartUrl(shared: URL, host: string, state: string, next: string): URL {
  const url = new URL(HANDOFF_START_PATH, shared);
  url.searchParams.set("host", host);
  // Only its hash: the state itself never leaves the domain it's for.
  url.searchParams.set("state", createHash("sha256").update(state).digest("hex"));
  url.searchParams.set("next", returnPath(next));
  return url;
}
