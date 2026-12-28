// The two ends of a sign-in on a workspace's custom domain (ADR 0063), here so they can be tested
// without a server. startHandoff runs on the shared host, finishHandoff on the domain.
import { WORKSPACE_SESSION_DAYS, type AuditGate, type SystemDatabase } from "@backcast/db";
import { signInUrl } from "./auth-messages.ts";
import { clientAddress, trustedProxyHops } from "./client-address.ts";
import { matchCustomHost, type CustomHost } from "./custom-host.ts";
import {
  HANDOFF_PATH,
  HANDOFF_REFUSED_PATH,
  HANDOFF_START_PATH,
  handoffCookieName,
  isStateHash,
  returnPath,
} from "./handoff-paths.ts";
import { secureCookie } from "./operate-as-cookie.ts";
import { workspaceSessionCookieName } from "./workspace-session-cookie.ts";

type Store = Pick<SystemDatabase, "workspaceSessions">;

/**
 * Never kept, and never named to another site. `same-origin` rather than `no-referrer`, which would
 * make the form's own post say its Origin is "null".
 */
function seeOther(location: string, cookies: string[] = []): Response {
  const headers = new Headers({
    location,
    "cache-control": "no-store",
    "referrer-policy": "same-origin",
  });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

const plain = (status: number, text: string) =>
  new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

/** The custom domain's own /sign-in, which gives the browser a state and comes to /auth/start. */
const domainSignIn = (at: CustomHost, next: string) =>
  `${at.origin}/sign-in?next=${encodeURIComponent(next)}`;

/**
 * Where a sign-in form on the shared host goes next (`next` is safe already: safeNext). On the way to
 * a custom domain that's the domain's own address, not the path of /auth/start here: Next would
 * follow a path itself, where only the browser can carry the token over. Its /sign-in begins again,
 * now signed in.
 */
export async function afterSignIn(next: string): Promise<string> {
  if (!next.startsWith(`${HANDOFF_START_PATH}?`)) return next;
  const query = new URLSearchParams(next.slice(HANDOFF_START_PATH.length));
  const at = await matchCustomHost(query.get("host")).catch(() => null);
  return at ? domainSignIn(at, returnPath(query.get("next"))) : next;
}

export interface StartDeps {
  system: Store;
  /**
   * The full sign-in the request brings, or null. Never a session as a member, or one already held
   * to a workspace: neither is a sign-in to hand on.
   */
  signIn: () => Promise<{ userId: string; signInId: string } | null>;
}

/**
 * GET /auth/start on the shared host. Sends someone signed in back to the custom domain with a
 * one-use token; someone signed out to sign in first; and someone who isn't in that workspace to a
 * page here that says so, telling the domain nothing. `host` only picks a domain a plugin knows:
 * the address gone to is that match's own.
 */
export async function startHandoff(request: Request, deps: StartDeps): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const stateHash = query.get("state");
  let at: CustomHost | null;
  try {
    at = await matchCustomHost(query.get("host"));
  } catch {
    return plain(503, "This address can't be checked right now. Try again in a minute.");
  }
  if (!at) return plain(404, "Not found");
  const next = returnPath(query.get("next"));
  // From a page there, which can't set the state (leaveUrl): its own /sign-in does, and comes back.
  if (stateHash === null) return seeOther(domainSignIn(at, next));
  if (!isStateHash(stateHash)) return plain(404, "Not found");
  const signedIn = await deps.signIn();
  if (!signedIn) {
    const again = new URLSearchParams({ host: at.host, state: stateHash, next });
    return seeOther(signInUrl(`${HANDOFF_START_PATH}?${again.toString()}`));
  }
  const token = await deps.system.workspaceSessions.handOff(
    { ...signedIn, workspaceId: at.workspaceId, host: at.host },
    stateHash,
    next,
  );
  if (!token) return seeOther(HANDOFF_REFUSED_PATH);
  // In the fragment: browsers send it to no server, and put it in no referrer.
  return seeOther(`${at.origin}${HANDOFF_PATH}#${token}`);
}

/** The value of one cookie in a Cookie header, or undefined. */
function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

const FAILED = `${HANDOFF_PATH}?failed=1`;
/** Far more than a form with one token needs. */
const MAX_BODY = 2048;

/**
 * POST /auth/handoff/finish on the custom domain, from the page the token came to. Starts the session
 * and goes where the person was going. Every refusal looks the same: from another page, with no
 * state or another's, for another domain, or with a token that's spent, old or made up.
 */
export async function finishHandoff(
  request: Request,
  deps: { system: Store; audit: Pick<AuditGate, "on"> },
): Promise<Response> {
  const at = await matchCustomHost(request.headers.get("host")).catch(() => null);
  if (!at) return plain(404, "Not found");
  // That page's own form is the only way in: another site's post never gets this far.
  if (request.headers.get("origin") !== at.origin) return seeOther(FAILED);
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return seeOther(FAILED);
  // One of no stated length is refused unread.
  const stated = request.headers.get("content-length") ?? "";
  const token =
    /^\d{1,9}$/.test(stated) && Number(stated) <= MAX_BODY
      ? await request
          .formData()
          .then((form) => form.get("token"))
          .catch(() => null)
      : null;
  const cookies = request.headers.get("cookie");
  const store = deps.system.workspaceSessions;
  const done =
    typeof token === "string"
      ? await store.redeem(token, cookieValue(cookies, handoffCookieName()) ?? "", at, {
          client: {
            ip: clientAddress(request.headers.get("x-forwarded-for"), trustedProxyHops()),
            userAgent: request.headers.get("user-agent"),
          },
          // Asked before the transaction, so a slow host never holds its locks.
          log: await deps.audit.on({ id: at.workspaceId, slug: at.slug }),
        })
      : null;
  if (!done) {
    // Two tabs may have asked at once, and the other finished: this one is signed in already.
    const held = cookieValue(cookies, workspaceSessionCookieName());
    if (held && (await store.active(held, at))) return seeOther("/");
    return seeOther(FAILED);
  }
  const rest = `Path=/; HttpOnly; SameSite=Lax${secureCookie() ? "; Secure" : ""}`;
  const seconds = WORKSPACE_SESSION_DAYS * 86_400;
  return seeOther(done.returnPath, [
    `${workspaceSessionCookieName()}=${done.token}; Max-Age=${seconds}; ${rest}`,
    `${handoffCookieName()}=; Max-Age=0; ${rest}`,
  ]);
}
