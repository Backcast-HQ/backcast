// The two ends of a sign-in on a workspace's custom domain (ADR 0063), here so they can be tested
// without a server. startHandoff runs on the shared host, finishHandoff on the domain.
import {
  hashToken,
  WORKSPACE_SESSION_DAYS,
  type AuditGate,
  type SignInSource,
  type SsoFinish,
  type SystemDatabase,
} from "@backcast/db";
import { signInUrl } from "./auth-messages.ts";
import { clientOf } from "./client-address.ts";
import { matchCustomHost } from "./custom-host.ts";
import {
  HANDOFF_ENTER_PATH,
  HANDOFF_PATH,
  HANDOFF_REFUSED_PATH,
  HANDOFF_START_PATH,
  handoffCookieName,
  isOnward,
  isStateHash,
  onwardUrl,
  returnPath,
  SSO_REFUSED_PATH,
  SSO_START_PATH,
} from "./handoff-paths.ts";
import { secureCookie } from "./operate-as-cookie.ts";
import { placeAt, servesOne, sharedPlace, type Place, type WorkspacePlace } from "./places.ts";
import { workspaceSessionCookieName } from "./workspace-session-cookie.ts";

type Store = Pick<SystemDatabase, "workspaceSessions" | "workspaceIdBySlug">;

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

/** The host's own page that gives the browser a state and comes to /auth/start. */
export const enterAt = (at: WorkspacePlace, next: string) =>
  `${at.origin}${at.custom ? "/sign-in" : HANDOFF_ENTER_PATH}?next=${encodeURIComponent(next)}`;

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
  return at ? enterAt({ ...at, custom: true }, returnPath(query.get("next"))) : next;
}

/**
 * The host and path a sign-in form's `next` (safe already) leads to, for a provider's way back. A path
 * is one on the shared host, where the form is, which may be a page of whoever runs this install.
 */
export function handoffTarget(next: string): { host: string | null; next: string } {
  if (next.startsWith(`${HANDOFF_START_PATH}?`)) {
    const query = new URLSearchParams(next.slice(HANDOFF_START_PATH.length));
    return { host: query.get("host"), next: returnPath(query.get("next")) };
  }
  const url = next.startsWith("/") ? null : URL.parse(next);
  return url
    ? { host: url.hostname, next: returnPath(`${url.pathname}${url.search}`) }
    : { host: next === "/" ? null : (sharedPlace()?.host ?? null), next: returnPath(next) };
}

export interface StartDeps {
  system: Store;
  /** The sign-in here to hand on for a workspace, or null (lib/session.ts: sharedSignIn). */
  signIn: (workspaceId: string) => Promise<({ userId: string } & SignInSource) | null>;
}

/**
 * GET /auth/start on the shared host. Sends someone signed in back to the custom domain, or the
 * workspace's own host after a provider signed them in (ADR 0064), with a one-use token; someone signed out to sign in first; and someone who isn't in that workspace to a
 * page here that says so, telling the domain nothing. `host` only picks a domain a plugin knows:
 * the address gone to is that match's own.
 */
export async function startHandoff(request: Request, deps: StartDeps): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const stateHash = query.get("state");
  let at: Place | null;
  try {
    at = await placeAt(query.get("host"), () => deps.system);
  } catch {
    return plain(503, "This address can't be checked right now. Try again in a minute.");
  }
  if (!servesOne(at)) return plain(404, "Not found");
  const next = returnPath(query.get("next"));
  // From a page there, which can't set the state (leaveUrl): its own /sign-in does, and comes back.
  if (stateHash === null) return seeOther(enterAt(at, next));
  if (!isStateHash(stateHash)) return plain(404, "Not found");
  const signedIn = await deps.signIn(at.workspaceId);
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

/** What finishing a provider's answer (ADR 0064) needs to know of the browser it's in. */
export interface SsoFinishDeps {
  /** The full sign-in this browser has, or null. `own` unless staff or a host started it. */
  signedIn: () => Promise<{ userId: string; own: boolean; sessionId: string } | null>;
  /** Ends it, and answers the cookies that do. */
  signOut: () => Promise<string[]>;
  /** Whether an address may have an account made for it (sign-up rules). */
  newAccount: (email: string) => Promise<boolean>;
}

/**
 * Where someone goes whose provider's word isn't enough. They've been vouched for, and hold the
 * state, so they may hear more than "it didn't work"; the page itself names nobody.
 */
function refusedUrl(finish: Extract<SsoFinish, { kind: "refused" }>): string {
  const { why, workspaceSlug, returnPath: back } = finish;
  if (why === "sign_in" || !workspaceSlug) return "/sign-in?error=sso_refused";
  const query = new URLSearchParams({ why });
  if (why === "account") {
    // To the provider again once they've signed in, which then joins them.
    const { host, next } = handoffTarget(back);
    const start = new URLSearchParams({
      workspace: workspaceSlug,
      ...(host ? { host } : {}),
      next,
    });
    query.set("next", `${SSO_START_PATH}?${start.toString()}`);
  }
  return `${SSO_REFUSED_PATH}?${query.toString()}`;
}

/** Where a refusal page's link may lead: to asking a provider again, and nowhere else. */
export const isSsoStart = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(`${SSO_START_PATH}?`);

const FAILED = `${HANDOFF_PATH}?failed=1`;
/** Far more than a form with one token and a yes needs. */
const MAX_BODY = 2048;

/**
 * POST /auth/handoff/finish on the host the token is for, from the page the token came to. Starts the session
 * and goes where the person was going. Every refusal looks the same: from another page, with no
 * state or another's, for another domain, or with a token that's spent, old or made up.
 *
 * On the shared host it's an identity provider's answer (ADR 0064). Here, not at the provider's own
 * post, is where it's settled whose account it is, since only here do the browser's cookies come
 * too. If it would sign out someone else, the person is asked first: whoever's link began it, nobody
 * ends up in another account without being told.
 */
export async function finishHandoff(
  request: Request,
  deps: {
    system: Store & Pick<SystemDatabase, "sso">;
    audit: Pick<AuditGate, "system">;
    sso?: SsoFinishDeps;
  },
): Promise<Response> {
  const at = await placeAt(request.headers.get("host"), () => deps.system).catch(() => null);
  if (!at) return plain(404, "Not found");
  // That page's own form is the only way in: another site's post never gets this far.
  if (request.headers.get("origin") !== at.origin) return seeOther(FAILED);
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return seeOther(FAILED);
  // One of no stated length is refused unread.
  const stated = request.headers.get("content-length") ?? "";
  const form =
    /^\d{1,9}$/.test(stated) && Number(stated) <= MAX_BODY
      ? await request.formData().catch(() => null)
      : null;
  const token = form?.get("token");
  const cookies = request.headers.get("cookie");
  const store = deps.system.workspaceSessions;
  const state = cookieValue(cookies, handoffCookieName()) ?? "";
  const client = clientOf(request);
  const log = async (workspaceId: string) => (await deps.audit.system(workspaceId)) !== null;
  let done: { token: string; returnPath: string } | null = null;
  let more: string[] = [];
  if (typeof token === "string" && at.workspaceId === null && deps.sso) {
    const { sso } = deps.system;
    const full = await deps.sso.signedIn();
    const held = full ? undefined : cookieValue(cookies, workspaceSessionCookieName());
    const holder = held ? await store.active(held, at) : null;
    const there = full
      ? { userId: full.userId, full: full.own, sessionId: full.sessionId }
      : holder && { userId: holder.user.id, full: false, sessionId: holder.sessionId };
    const finish = await sso.finish(token, state, {
      host: at.host,
      there,
      switching: form?.get("switch") === "1",
      newAccount: deps.sso.newAccount,
      log,
      client,
    });
    if (finish.kind === "refused") {
      const about = await sso.byId(finish.provider.id);
      if (about && (await log(about.workspaceId))) await sso.noteRefused(about, client);
      return seeOther(refusedUrl(finish));
    }
    if (finish.kind === "switch") {
      // The page reads whose it is by the token's hash, with the state; the token stays a fragment.
      return seeOther(`${HANDOFF_PATH}?switch=${hashToken(finish.token)}#${finish.token}`);
    }
    if (finish.kind === "in") {
      done = finish;
      // They said yes, or nobody else was: the browser is this person's now.
      if (full && full.userId !== finish.userId) more = await deps.sso.signOut();
    }
  } else if (typeof token === "string") {
    const where = at.custom ? { ...at, logged: "auth.handed_off" as const } : at;
    done = await store.redeem(token, state, where, { client, log });
  }
  if (!done) {
    // Two tabs may have asked at once, and the other finished: this one is signed in already.
    const held = cookieValue(cookies, workspaceSessionCookieName());
    if (held && (await store.active(held, at))) return seeOther("/");
    return seeOther(FAILED);
  }
  const rest = `Path=/; HttpOnly; SameSite=Lax${secureCookie() ? "; Secure" : ""}`;
  const seconds = WORKSPACE_SESSION_DAYS * 86_400;
  return seeOther(isOnward(done.returnPath) ? onwardUrl(done.returnPath) : done.returnPath, [
    `${workspaceSessionCookieName()}=${done.token}; Max-Age=${seconds}; ${rest}`,
    `${handoffCookieName()}=; Max-Age=0; ${rest}`,
    ...more,
  ]);
}
