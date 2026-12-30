// What Better Auth's own routes don't do about a sign-in, done in a hook just after them (ADR 0065):
//
// - Google's or Microsoft's callback turned away because the address has an account it can't join: the
//   attempt is held, and the browser sent to the page that says so;
// - the callback joined a provider to an account: the change is recorded;
// - a provider vouched for the address of an account with no password: the address is confirmed.
//   With one, it isn't, or whoever knows that password would be let into a confirmed account;
// - a sign-in finished after the way it came in had gone: the session is deleted.
import {
  accounts,
  auditSummary,
  confirmAddress,
  HELD_SIGN_IN_SECONDS,
  holdSignIn,
  lockAccount,
  recordAccountChange,
  retryDeadlock,
  sessions,
  type SocialWay,
} from "@backcast/db";
import { APIError, createAuthMiddleware, getOAuthState, isAPIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { AsyncLocalStorage } from "node:async_hooks";
import { PASSWORD, type AccountDeps } from "./account.ts";
import { plainAddress } from "./address.ts";
import { heldCookieName } from "./held.ts";

/** What one trip through the callback route learned on the way. */
interface Trip {
  /** Whoever the provider says came back. */
  profile?: {
    provider: SocialWay;
    claims: Record<string, unknown>;
    /** The address it gave, as addresses are compared here. */
    email: string;
    vouched: boolean;
  };
  /** The callback added the provider to this account. */
  added?: { userId: string; provider: string };
  /** The account was made on this trip, so nothing was joined. */
  signedUp?: boolean;
}

interface CallbackDeps extends AccountDeps {
  /** The page for a held sign-in, absolute. Null: a refusal goes back to sign-in, as it always has. */
  heldURL: string | null;
  secure: boolean;
  /** Left when a sign-in joined a provider to the account (AuthConfig.joinedCookie). */
  joinedCookie: { name: string; domain?: string } | null;
}

/** Where the callback sends someone whose sign-in has just stopped counting. */
const STALE = "please_restart_the_process";

/**
 * Whether a refusal is one to hold. Better Auth says `account_not_linked` for an account it won't
 * join. An address the provider doesn't vouch for may have no account (`unable_to_create_user`), or
 * be the signed-in person's own (`unable_to_link_account`): those are held just the same, so the
 * answer doesn't say which it was.
 */
function holds(error: string | null, vouched: boolean): boolean {
  if (error === "account_not_linked") return true;
  return !vouched && (error === "unable_to_create_user" || error === "unable_to_link_account");
}

/** The `error` on a redirect the callback answered with. */
function errorIn(returned: unknown, base: string): string | null {
  // A redirect is thrown as an error of the framework's own class, not Better Auth's.
  if (!isAPIError(returned)) return null;
  const location = new Headers(returned.headers).get("location");
  return (location && URL.parse(location, base)?.searchParams.get("error")) || null;
}

export function callbackHook(deps: CallbackDeps) {
  const trips = new AsyncLocalStorage<Trip>();
  const { db } = deps;

  const hasWay = async (userId: string, provider: string, accountId: string) => {
    const [row] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.providerId, provider),
          eq(accounts.accountId, accountId),
        ),
      );
    return row !== undefined;
  };

  /**
   * A provider has just vouched for an account's address, so its own sign-in needs no mark any more.
   * The address is confirmed too, unless the account has a password: nobody proved that one, and it
   * would go on working.
   */
  async function vouchedFor(
    userId: string,
    provider: string,
    accountId: string,
    email: string,
  ): Promise<void> {
    const mark = () =>
      db.transaction(async (tx) => {
        const account = await lockAccount(tx, { userId });
        if (!account || account.email !== email) return;
        const its = and(
          eq(accounts.userId, userId),
          eq(accounts.providerId, provider),
          eq(accounts.accountId, accountId),
        );
        await tx
          .update(accounts)
          .set({ unvouched: false })
          .where(and(its, eq(accounts.unvouched, true)));
        if (account.confirmed) return;
        const passwords = and(eq(accounts.userId, userId), eq(accounts.providerId, PASSWORD));
        if ((await tx.$count(accounts, passwords)) === 0) await confirmAddress(tx, userId);
      });
    await retryDeadlock(mark);
  }

  /** The provider was joined to an account that was there already, by Better Auth. */
  async function joined(userId: string, way: SocialWay, headers: Headers | null) {
    const account = await deps.change(userId, headers, async (tx, log) => {
      const found = await lockAccount(tx, { userId });
      if (!found) return null;
      const summary = auditSummary("auth.way_added", way);
      await recordAccountChange(tx, found, log, "auth.way_added", summary);
      return found;
    });
    if (account) deps.tell({ type: "way_added", way, user: account, headers });
  }

  const after = createAuthMiddleware(async (ctx) => {
    const fresh = ctx.context.newSession;
    if (ctx.path === "/sign-in/email" && fresh) {
      // The password was checked, and then a session made. If it was changed or taken away between
      // the two, every sign-in was ended before this one was there to end.
      const [now] = await db
        .select({ hash: accounts.password })
        .from(accounts)
        .where(and(eq(accounts.userId, fresh.user.id), eq(accounts.providerId, PASSWORD)));
      const password = String((ctx.body as { password?: unknown }).password ?? "");
      if (now?.hash && (await ctx.context.password.verify({ hash: now.hash, password }))) return;
      await db.delete(sessions).where(eq(sessions.token, fresh.session.token));
      throw new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD" });
    }
    const trip = trips.getStore();
    if (ctx.path !== "/callback/:id" || !trip?.profile) return;
    const { provider, claims, email, vouched } = trip.profile;
    const theirs = ctx.context.socialProviders.find((p) => p.id === provider);
    if (!theirs) return;
    // Better Auth's own reading of who this is, so what's held is what it would have joined.
    const accountId = String(await theirs.accountSubject({ tokens: {}, profile: claims }));
    const state = await getOAuthState();
    if (fresh && !(await hasWay(fresh.user.id, provider, accountId))) {
      await db.delete(sessions).where(eq(sessions.token, fresh.session.token));
      const back = new URL(state?.errorURL ?? "/sign-in", ctx.context.baseURL);
      back.searchParams.set("error", STALE);
      throw ctx.redirect(back.toString());
    }
    const added = trip.signedUp ? undefined : trip.added;
    if (added) await joined(added.userId, provider, ctx.headers ?? null);
    if (added && fresh && deps.joinedCookie) {
      const { name, domain } = deps.joinedCookie;
      const rest = { sameSite: "lax", secure: deps.secure, path: "/", maxAge: 60 } as const;
      ctx.setCookie(name, provider, domain ? { ...rest, domain } : rest);
    }
    const userId = fresh?.user.id ?? added?.userId;
    if (vouched && userId) await vouchedFor(userId, provider, accountId, email);
    const error = errorIn(ctx.context.returned, ctx.context.baseURL);
    if (!deps.heldURL || !holds(error, vouched)) return;
    const token = await holdSignIn(db, {
      provider,
      accountId,
      email,
      name: typeof claims.name === "string" ? claims.name.trim() : null,
      providerVouched: vouched,
      returnPath: state?.callbackURL ?? "/",
    });
    ctx.setCookie(heldCookieName(deps.secure), token, {
      httpOnly: true,
      sameSite: "lax",
      secure: deps.secure,
      path: "/",
      maxAge: HELD_SIGN_IN_SECONDS,
    });
    throw ctx.redirect(deps.heldURL);
  });

  return {
    after,
    /** Runs a request, with somewhere to note what the callback learns. */
    run: <T>(fn: () => T): T => trips.run({}, fn),
    /** Notes who came back, from the provider's mapProfileToUser. */
    came(
      provider: SocialWay,
      claims: Record<string, unknown>,
      vouched: boolean,
    ): { emailVerified: boolean; email?: string } {
      const email = plainAddress(claims.email);
      // One that would be read as somebody else's address: nobody's, so nothing is found or held.
      if (!email) return { emailVerified: false, email: "" };
      const trip = trips.getStore();
      if (trip) trip.profile = { provider, claims, email, vouched };
      return { emailVerified: vouched };
    },
    /** Whether this is a provider's callback, where Better Auth must confirm no address itself. */
    returning: (): boolean => trips.getStore()?.profile !== undefined,
    /** Notes a way in Better Auth added, from its hooks. */
    added(userId: string, provider: string): void {
      const trip = trips.getStore();
      if (trip) trip.added = { userId, provider };
    },
    signedUp(): void {
      const trip = trips.getStore();
      if (trip) trip.signedUp = true;
    },
  };
}
