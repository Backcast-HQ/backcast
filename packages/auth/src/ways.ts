// The ways a person signs in, listed and changed by them from their account page (ADR 0065). Every
// check is here, whatever the page does: a full sign-in, a recent one, and never the last way in.
import {
  accounts,
  auditSummary,
  endPasswordResets,
  endSignIns,
  lockAccount,
  recordAccountChange,
  sessions,
  type AccountLog,
  type LockedAccount,
  type ScopedTx,
  type SocialWay,
} from "@backcast/db";
import { and, eq, sql } from "drizzle-orm";
import {
  PASSWORD,
  PASSWORD_LENGTH,
  passwordProblem,
  type AccountChange,
  type AccountDeps,
  type PasswordProblem,
  type SignInWay,
} from "./account.ts";
import { dropUnvouched, savePassword, unvouchedWays } from "./reset.ts";

/** How recent a sign-in must be to change how someone signs in. */
export const RECENT_SIGN_IN_MS = 15 * 60_000;

export interface WaysView {
  /** Which are on. */
  on: SignInWay[];
  /** Which this install offers, so which can be added. */
  offered: SignInWay[];
  /**
   * Microsoft or Google, when it never vouched for the address: joined with the password, or a mailed
   * link. A new password removes it.
   */
  unvouched: SocialWay[];
  /** The sign-in is recent enough to change them; if not, signing in again is. */
  recent: boolean;
}

export type WayRefusal =
  /** No full sign-in, or it has ended. One held to a workspace doesn't count. */
  | "signed_out"
  | "not_recent"
  /** Nothing that works would be left. */
  | "last_way"
  /** Only a way nobody vouched for would be left with the password gone, and that goes with it. */
  | "only_unvouched"
  /** Changed so often lately that the owner's emailed links couldn't keep up. */
  | "too_often"
  /** There already, or not there to remove. */
  | "no_change"
  | "not_offered"
  /** Changing or removing a password takes the one there is. */
  | "wrong_password"
  | PasswordProblem;
export type WayOutcome =
  | {
      ok: true;
      /** It was there, and was changed; false for a first password, or anything else. */
      changed: boolean;
      /** Ways in that went with the old password: their provider never vouched for the address. */
      removed: SocialWay[];
    }
  | { ok: false; reason: WayRefusal };

export interface WaysToSignIn {
  /** The signed-in person's ways in. Null without a full sign-in of their own. */
  list(headers: Headers): Promise<WaysView | null>;
  /**
   * Sets a first password, or changes the one there, which takes `current`. A change ends every
   * sign-in and starts a new one in this browser. Count it against sign-in's own limits first.
   */
  setPassword(password: string, current: string | null, headers: Headers): Promise<WayOutcome>;
  /**
   * Takes a way in away, ends every sign-in and starts a new one in this browser. Never the last that
   * works. Removing the password takes `current`, or a stolen session could remove it and set another,
   * and any way nobody vouched for goes with it, as when it's changed.
   */
  remove(way: SignInWay, current: string | null, headers: Headers): Promise<WayOutcome>;
  /** Where to send them to add Google or Microsoft. The callback adds it (callback.ts). */
  add(
    way: SocialWay,
    back: { callbackURL: string; errorCallbackURL: string },
    headers: Headers,
  ): Promise<{ ok: true; url: string } | { ok: false; reason: WayRefusal }>;
}

interface WaysDeps extends AccountDeps {
  offered: readonly SocialWay[];
  /** Password sign-in needs a confirmed address (AuthConfig.emailVerification). */
  mustConfirm: boolean;
  hash: (password: string) => Promise<string>;
  verify: (input: { hash: string; password: string }) => Promise<boolean>;
  /** A new sign-in in this browser in place of one just ended, as old as that was. */
  renew(userId: string, startedAt: Date, headers: Headers): Promise<string | null>;
  /** Better Auth's session for these headers, read from the database. */
  session(headers: Headers): Promise<{ id: string; userId: string; createdAt: Date } | null>;
  /** Better Auth's linkSocialAccount. */
  link(
    body: { provider: SocialWay; callbackURL: string; errorCallbackURL: string },
    headers: Headers,
  ): Promise<{ url: string }>;
}

const wayOf = (provider: string): SignInWay | null =>
  provider === PASSWORD
    ? "password"
    : provider === "google" || provider === "microsoft"
      ? provider
      : null;

/** The transaction is undone: this would end the owner's emailed links once too often. */
class TooOftenError extends Error {}

export function waysToSignIn(deps: WaysDeps): WaysToSignIn {
  const { db } = deps;

  async function waysOn(tx: Pick<ScopedTx, "select">, userId: string): Promise<SignInWay[]> {
    const rows = await tx
      .select({ provider: accounts.providerId })
      .from(accounts)
      .where(eq(accounts.userId, userId))
      .orderBy(accounts.createdAt);
    const on = rows.map((r) => wayOf(r.provider)).filter((w) => w !== null);
    return [...new Set(on)];
  }

  const recent = (createdAt: Date) => Date.now() - createdAt.getTime() <= RECENT_SIGN_IN_MS;

  /** Whoever is asking, if they've signed in recently. */
  async function asker(headers: Headers) {
    const session = await deps.session(headers);
    if (!session) return "signed_out" as const;
    return recent(session.createdAt) ? session : ("not_recent" as const);
  }

  type Changed = Pick<AccountChange, "type" | "way" | "removed">;

  const passwordHash = async (tx: Pick<ScopedTx, "select">, userId: string) => {
    const its = and(eq(accounts.userId, userId), eq(accounts.providerId, PASSWORD));
    const [row] = await tx.select({ hash: accounts.password }).from(accounts).where(its);
    return row?.hash ?? null;
  };

  /** The hash of the password there is, checked against `current`; null for none; false for wrong. */
  async function proved(userId: string, current: string | null): Promise<string | null | false> {
    const hash = await passwordHash(db, userId);
    if (hash === null) return null;
    if (!current || current.length > PASSWORD_LENGTH.max) return false;
    return (await deps.verify({ hash, password: current })) && hash;
  }

  /** Everything someone signs in with, to tell whether any of it has changed. */
  const everyWay = async (tx: Pick<ScopedTx, "select">, userId: string) =>
    JSON.stringify(
      await tx
        .select({ id: accounts.id, hash: accounts.password })
        .from(accounts)
        .where(eq(accounts.userId, userId))
        .orderBy(accounts.id),
    );

  /** Makes a change as the person asking, with their account held and their sign-in still there. */
  async function change(
    headers: Headers,
    fn: (tx: ScopedTx, account: LockedAccount, log: AccountLog) => Promise<Changed | WayRefusal>,
  ): Promise<WayOutcome> {
    const session = await asker(headers);
    if (typeof session === "string") return { ok: false, reason: session };
    const done = await deps
      .change(session.userId, headers, async (tx, log) => {
        const user = await lockAccount(tx, { userId: session.userId });
        // Ended while this was waiting: a reset or a takeover got there first.
        const [still] = await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.id, session.id), sql`${sessions.expiresAt} > now()`));
        if (!user || !still) return "signed_out" as const;
        const change = await fn(tx, user, log);
        if (typeof change === "string") return change;
        if (change.type === "way_added") return { user, change, ways: null };
        if (!(await endPasswordResets(tx, user.id))) throw new TooOftenError();
        // This one too, and what came from it: a copy of its cookie would live on.
        await endSignIns(tx, user.id, { keepResets: true });
        return { user, change, ways: await everyWay(tx, user.id) };
      })
      .catch((error: unknown) => {
        if (error instanceof TooOftenError) return "too_often" as const;
        throw error;
      });
    if (typeof done === "string") return { ok: false, reason: done };
    const { user, change, ways } = done;
    if (ways !== null) {
      const token = await deps.renew(user.id, session.createdAt, headers);
      // A reset or a takeover came in between: that ended every sign-in, and this isn't one any more.
      if (token && (await everyWay(db, user.id)) !== ways) {
        await db.delete(sessions).where(eq(sessions.token, token));
      }
    }
    deps.tell({ ...change, user, headers });
    const changed = change.type === "password_changed";
    return { ok: true, changed, removed: change.removed ?? [] };
  }

  return {
    async list(headers) {
      const session = await deps.session(headers);
      if (!session) return null;
      return {
        on: await waysOn(db, session.userId),
        unvouched: await unvouchedWays(db, session.userId),
        offered: ["password", ...deps.offered],
        recent: recent(session.createdAt),
      };
    },

    async setPassword(password, current, headers) {
      const problem = passwordProblem(password);
      if (problem) return { ok: false, reason: problem };
      const asking = await asker(headers);
      if (typeof asking === "string") return { ok: false, reason: asking };
      const was = await proved(asking.userId, current);
      if (was === false) return { ok: false, reason: "wrong_password" };
      const hash = await deps.hash(password);
      return change(headers, async (tx, account, log) => {
        // Set or changed since it was checked.
        if ((await passwordHash(tx, account.id)) !== was) return "wrong_password";
        const had = was !== null;
        const removed = had ? await dropUnvouched(tx, account, log) : [];
        await savePassword(tx, account.id, hash);
        const action = "auth.password_changed";
        const summary = auditSummary(action, had ? "changed" : "added");
        await recordAccountChange(tx, account, log, action, summary);
        return { type: had ? "password_changed" : "way_added", way: "password", removed };
      });
    },

    async remove(way, current, headers) {
      const asking = await asker(headers);
      if (typeof asking === "string") return { ok: false, reason: asking };
      const was = way === "password" ? await proved(asking.userId, current) : null;
      if (was === false) return { ok: false, reason: "wrong_password" };
      return change(headers, async (tx, account, log) => {
        if (way === "password" && (await passwordHash(tx, account.id)) !== was) {
          return "wrong_password";
        }
        const on = await waysOn(tx, account.id);
        if (!on.includes(way)) return "no_change";
        const works = (w: SignInWay) =>
          w === "password" ? !deps.mustConfirm || account.confirmed : deps.offered.includes(w);
        const left = on.filter((w) => w !== way && works(w));
        if (left.length === 0) return "last_way";
        // Whoever had the password for a moment could have added one of these (dropUnvouched).
        const unvouched: SignInWay[] =
          way === "password" ? await unvouchedWays(tx, account.id) : [];
        if (left.every((w) => unvouched.includes(w))) return "only_unvouched";
        const removed = way === "password" ? await dropUnvouched(tx, account, log) : [];
        await tx
          .delete(accounts)
          .where(
            and(
              eq(accounts.userId, account.id),
              eq(accounts.providerId, way === "password" ? PASSWORD : way),
            ),
          );
        const summary = auditSummary("auth.way_removed", way);
        await recordAccountChange(tx, account, log, "auth.way_removed", summary);
        return { type: "way_removed", way, removed };
      });
    },

    async add(way, back, headers) {
      const asking = await asker(headers);
      if (typeof asking === "string") return { ok: false, reason: asking };
      if (!deps.offered.includes(way)) return { ok: false, reason: "not_offered" };
      if ((await waysOn(db, asking.userId)).includes(way))
        return { ok: false, reason: "no_change" };
      const { url } = await deps.link({ provider: way, ...back }, headers);
      return { ok: true, url };
    },
  };
}
