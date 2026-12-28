// A Google or Microsoft sign-in that has to wait (ADR 0065): the address has an account its owner never
// confirmed, or the provider doesn't vouch for the address. It ends with the account's password, or
// with the address's owner taking the account over. Never on the provider's word alone.
//
// Every function takes the token in the browser's cookie, which is all that finds the attempt.
import {
  auditSummary,
  confirmAddress,
  followHeldLink,
  heldSignIn,
  heldSignInLink,
  leftBehind,
  lockAccount,
  recordAccountChange,
  spendHeldSignIn,
  takeOver,
  tryHeldPassword,
  accounts,
  users,
  type AccountLog,
  type HeldSignIn,
  type LeftBehind,
  type LockedAccount,
  type Revoked,
  type ScopedTx,
  type SocialWay,
} from "@backcast/db";
import { and, eq } from "drizzle-orm";
import {
  PASSWORD,
  PASSWORD_LENGTH,
  takesOver,
  type AccountDeps,
  type NewPerson,
} from "./account.ts";

/** What the page about a held sign-in may show. */
export type HeldView =
  /** The provider doesn't vouch: the same whether or not the address has an account. */
  | { proven: false; provider: SocialWay; email: string }
  | {
      /** The provider vouches for the address, or its owner opened a mailed link. */
      proven: true;
      provider: SocialWay;
      email: string;
      /** Null when there's none: going on makes one. */
      account: HeldAccount | null;
    };

/** The account at an address whose owner is the one asking. */
export interface HeldAccount {
  hasPassword: boolean;
  /** What going on without the password would end, by name; null when it ends nothing. */
  takeOver: LeftBehind | null;
}

/** Why a held sign-in didn't go through. */
export type HeldRefusal =
  /** Run out, used, or out of tries: start again. */
  | "expired"
  | "wrong_password"
  /** The right password, but the install asks people to confirm their address and this one isn't. */
  | "unconfirmed"
  /** The provider doesn't vouch for the address, and no mailed link has been opened. */
  | "not_proven"
  /** There's no account, and the sign-up rules don't let this address have one. */
  | "no_sign_up";

export type HeldOutcome =
  | {
      ok: true;
      returnPath: string;
      way: SocialWay;
      tookOver: Revoked | null;
      /** The account was made just now. */
      signedUp: boolean;
    }
  | { ok: false; reason: HeldRefusal };

export interface HeldSignIns {
  /** What a held sign-in's page shows, or null when there's none to show. */
  view(token: string): Promise<HeldView | null>;
  /**
   * Goes on with the account's password: both ways work from then on. The address counts as confirmed
   * if it was proven too. Count it against sign-in's own limits first.
   */
  withPassword(token: string, password: string, headers: Headers): Promise<HeldOutcome>;
  /**
   * Goes on as the address's owner, with no password. An account never confirmed is taken over, but
   * for the keys and links in `keep` that its owner recognized (ADR 0065). With no account, the
   * sign-up rules are asked, and one is made.
   */
  asOwner(token: string, keep: ReadonlySet<string>, headers: Headers): Promise<HeldOutcome>;
  /**
   * The token for a link that proves the address, to mail to it. Null when there's nobody to mail:
   * the caller must have answered already, so nobody can tell.
   */
  link(token: string): Promise<{ email: string; link: string } | null>;
  /** Opens that link, in the browser that asked for it. False anywhere else. */
  followLink(token: string, link: string): Promise<boolean>;
}

interface HeldDeps extends AccountDeps {
  password: () => Promise<{
    hash(password: string): Promise<string>;
    verify(input: { hash: string; password: string }): Promise<boolean>;
  }>;
  /** Password sign-in needs a confirmed address (AuthConfig.emailVerification). */
  mustConfirm: boolean;
  /** The rule about sign-ups through a provider, for an address that has been proven. */
  maySignUp(email: string): Promise<boolean>;
  /** Makes the account, asking that rule again. Null when it refuses. */
  signUp(person: NewPerson, headers: Headers): Promise<string | null>;
  /** Starts the session, unless the way in it came from has gone since. */
  startSession(userId: string, way: HeldSignIn, headers: Headers): Promise<boolean>;
}

/** The transaction is undone: someone else's sign-in with this provider got there first. */
class WayTakenError extends Error {}

export function heldSignIns(deps: HeldDeps): HeldSignIns {
  const { db } = deps;

  /** The account at an address and its ways in: one query, whether or not there is one. */
  async function find(email: string) {
    const rows = await db
      .select({
        id: users.id,
        confirmed: users.emailVerified,
        madeByProvider: users.madeByProvider,
        provider: accounts.providerId,
        hash: accounts.password,
      })
      .from(users)
      .leftJoin(accounts, eq(accounts.userId, users.id))
      .where(eq(users.email, email));
    const [user] = rows;
    if (!user) return null;
    const ways = rows.filter((r) => r.provider !== null);
    const hash = ways.find((w) => w.provider === PASSWORD)?.hash ?? null;
    const { id, confirmed, madeByProvider } = user;
    return { id, confirmed, madeByProvider, hash, ways: ways.length };
  }

  /** Adds the provider to the account, marked when the provider doesn't vouch for the address. */
  async function join(tx: ScopedTx, userId: string, held: HeldSignIn) {
    const { provider, accountId, providerVouched } = held;
    const added = await tx
      .insert(accounts)
      .values({ userId, providerId: provider, accountId, unvouched: !providerVouched })
      .onConflictDoNothing()
      .returning({ id: accounts.id });
    if (added.length === 0) throw new WayTakenError();
  }

  type Joined = {
    account: LockedAccount;
    held: HeldSignIn;
    tookOver: Revoked | null;
    /** The account was made for this sign-in, by it or by another press of the same button. */
    signedUp?: boolean;
  };

  /** Runs the joining and, once it's saved, signs the person in and says so. */
  async function finish(
    userId: string | null,
    headers: Headers,
    fn: Parameters<typeof deps.change<Joined | HeldRefusal>>[2],
  ): Promise<HeldOutcome> {
    const done = await deps.change(userId, headers, fn).catch((error: unknown) => {
      if (error instanceof WayTakenError) return "expired" as const;
      throw error;
    });
    if (typeof done === "string") return { ok: false, reason: done };
    const { account, held, tookOver, signedUp = false } = done;
    const type = tookOver ? "taken_over" : "way_added";
    const revoked = tookOver ? { revoked: tookOver } : {};
    // Nobody had an account to be told about.
    if (!signedUp) deps.tell({ type, way: held.provider, user: account, headers, ...revoked });
    if (!(await deps.startSession(account.id, held, headers))) {
      return { ok: false, reason: "expired" };
    }
    return { ok: true, returnPath: held.returnPath, way: held.provider, tookOver, signedUp };
  }

  return {
    async view(token) {
      const held = await heldSignIn(db, token);
      if (!held) return null;
      const { provider, email } = held;
      if (!held.proven) return { proven: false, provider, email };
      const found = await find(email);
      if (!found) return { proven: true, provider, email, account: null };
      const ends = takesOver(found, found.ways);
      const account = {
        hasPassword: found.hash !== null,
        takeOver: ends ? await leftBehind(db, found.id) : null,
      };
      return { proven: true, provider, email, account };
    },

    async withPassword(token, password, headers) {
      const { hash, verify } = await deps.password();
      const held = await tryHeldPassword(db, token);
      if (!held) return { ok: false, reason: "expired" };
      // Nobody's: longer than any may be, and slow to hash.
      if (password.length > PASSWORD_LENGTH.max) return { ok: false, reason: "wrong_password" };
      const found = await find(held.email);
      if (!found?.hash) {
        // As long as checking one takes, so an address with no account can't be told by the time.
        await hash(password);
        return { ok: false, reason: "wrong_password" };
      }
      const checked = found.hash;
      if (!(await verify({ hash: checked, password }))) {
        return { ok: false, reason: "wrong_password" };
      }
      return finish(found.id, headers, async (tx, log) => {
        const account = await lockAccount(tx, { userId: found.id });
        if (!account) return "wrong_password";
        // Changed or taken away since it was checked.
        const [now] = await tx
          .select({ hash: accounts.password })
          .from(accounts)
          .where(and(eq(accounts.userId, account.id), eq(accounts.providerId, PASSWORD)));
        if (now?.hash !== checked) return "wrong_password";
        if (deps.mustConfirm && !account.confirmed && !held.proven) return "unconfirmed";
        const spent = await spendHeldSignIn(tx, token);
        if (!spent) return "expired";
        await join(tx, account.id, spent);
        if (spent.proven) await confirmAddress(tx, account.id);
        const summary = auditSummary("auth.way_added", spent.provider);
        await recordAccountChange(tx, account, log, "auth.way_added", summary);
        return { account, held: spent, tookOver: null };
      });
    },

    async asOwner(token, keep, headers) {
      const held = await heldSignIn(db, token);
      if (!held) return { ok: false, reason: "expired" };
      if (!held.proven) return { ok: false, reason: "not_proven" };
      let userId = (await find(held.email))?.id ?? null;
      if (!userId) {
        const { email, name, provider: providerId } = held;
        const person = { email, name: name ?? "", providerId };
        userId = await deps.signUp(person, headers).catch(async (error: unknown) => {
          // Made by somebody else in the same moment: gone on with below, by its own rules.
          const made = await find(held.email);
          if (!made) throw error;
          return made.id;
        });
        if (!userId) return { ok: false, reason: "no_sign_up" };
      }
      const takeOrJoin = async (tx: ScopedTx, log: AccountLog): Promise<Joined | HeldRefusal> => {
        const account = await lockAccount(tx, { email: held.email });
        if (!account) return "expired";
        const spent = await spendHeldSignIn(tx, token);
        if (!spent?.proven) return "expired";
        const ways = await tx.$count(accounts, eq(accounts.userId, account.id));
        const tookOver = takesOver(account, ways) ? await takeOver(tx, account, keep, log) : null;
        await confirmAddress(tx, account.id);
        await join(tx, account.id, spent);
        const summary = auditSummary("auth.way_added", spent.provider);
        await recordAccountChange(tx, account, log, "auth.way_added", summary);
        // One made with its address proven has no way in until now: only a sign-up's.
        return { account, held: spent, tookOver, signedUp: account.confirmed && ways === 0 };
      };
      return finish(userId, headers, takeOrJoin);
    },

    async link(token) {
      const held = await heldSignIn(db, token);
      if (!held || held.proven) return null;
      const { email } = held;
      if (!(await find(email)) && !(await deps.maySignUp(email))) return null;
      const link = await heldSignInLink(db, token);
      return link ? { email, link } : null;
    },

    followLink: (token, link) => followHeldLink(db, token, link),
  };
}

/** The name of the cookie that holds the token. Over https no other host can set it. */
export function heldCookieName(secure: boolean): string {
  return `${secure ? "__Host-" : ""}backcast-held-sign-in`;
}
