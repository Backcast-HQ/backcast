// Confirming a new account's address (ADR 0065). The emailed link proves the address and nothing
// about who made the account: anyone can sign up with someone else's. So opening it changes nothing.
// The account's password beside it confirms the address, and without the password whoever opened it
// may only take the account over.
import {
  accounts,
  confirmAddress,
  issuePasswordReset,
  lockAccount,
  retryDeadlock,
  users,
} from "@backcast/db";
import { verifyJWT } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { PASSWORD, PASSWORD_LENGTH, type AccountDeps } from "./account.ts";

/** What the page behind a confirmation link shows. */
export interface ConfirmView {
  email: string;
  /** When the account was made: the owner knows whether that was them. */
  madeAt: Date;
}

export type ConfirmOutcome =
  | { ok: true; email: string }
  /** `expired`: run out, never one, or the address is confirmed or the password changed since. */
  | { ok: false; reason: "expired" | "wrong_password" };

export interface Confirmations {
  /** What a link is for. Changes nothing. Null when it isn't good any more. */
  view(token: string): Promise<ConfirmView | null>;
  /**
   * Confirms the address with the account's password, and signs nobody in. Count it against
   * sign-in's own limits first.
   */
  withPassword(token: string, password: string): Promise<ConfirmOutcome>;
  /**
   * For whoever didn't make the account, or doesn't remember its password: the token of a link that
   * sets a new one and takes the account over (reset.ts). Null when the link isn't good any more.
   */
  asOwner(token: string): Promise<string | null>;
}

interface ConfirmDeps extends AccountDeps {
  /** Signs the links (createEmailVerificationToken). */
  secret: string;
  verify: (input: { hash: string; password: string }) => Promise<boolean>;
}

/** The link for a token. In the fragment, which browsers send to no server. */
export function confirmationUrl(page: string, token: string, callbackURL: string): string {
  return `${page}?next=${encodeURIComponent(callbackURL)}#${token}`;
}

export function confirmations(deps: ConfirmDeps): Confirmations {
  const { db } = deps;

  /** The account a link is for, while its address still waits to be confirmed. */
  async function waiting(token: string) {
    const claims = await verifyJWT<Record<string, unknown>>(token, deps.secret);
    // One that names another address is for changing it, which nothing here does.
    if (!claims || typeof claims.userId !== "string" || claims.updateTo !== undefined) return null;
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        madeAt: users.createdAt,
        passwordSet: accounts.updatedAt,
      })
      .from(users)
      .leftJoin(accounts, and(eq(accounts.userId, users.id), eq(accounts.providerId, PASSWORD)))
      .where(and(eq(users.id, claims.userId), eq(users.emailVerified, false)));
    if (!user || user.email !== claims.email) return null;
    // It was about the password there was. One set since, by an operator's link say, ends it. A token
    // is dated in whole seconds.
    const set = user.passwordSet && Math.floor(user.passwordSet.getTime() / 1000);
    const made = typeof claims.iat === "number" ? claims.iat : 0;
    return set && set > made ? null : user;
  }

  return {
    async view(token) {
      const user = await waiting(token);
      return user && { email: user.email, madeAt: user.madeAt };
    },

    async withPassword(token, password) {
      const user = await waiting(token);
      if (!user) return { ok: false, reason: "expired" };
      // Nobody's: longer than any may be, and slow to hash.
      if (password.length > PASSWORD_LENGTH.max) return { ok: false, reason: "wrong_password" };
      const itsPassword = and(eq(accounts.userId, user.id), eq(accounts.providerId, PASSWORD));
      const [checked] = await db
        .select({ hash: accounts.password })
        .from(accounts)
        .where(itsPassword);
      if (!checked?.hash || !(await deps.verify({ hash: checked.hash, password }))) {
        return { ok: false, reason: "wrong_password" };
      }
      const confirm = () =>
        db.transaction(async (tx) => {
          const account = await lockAccount(tx, { userId: user.id });
          const [now] = await tx
            .select({ hash: accounts.password })
            .from(accounts)
            .where(itsPassword);
          // Changed since it was checked: a takeover got there first.
          if (!account || now?.hash !== checked.hash) return false;
          await confirmAddress(tx, user.id);
          return true;
        });
      const done = await retryDeadlock(confirm);
      return done ? { ok: true, email: user.email } : { ok: false, reason: "wrong_password" };
    },

    async asOwner(token) {
      const user = await waiting(token);
      if (!user) return null;
      return (await issuePasswordReset(db, user.email, { mailed: true }))?.token ?? null;
    },
  };
}
