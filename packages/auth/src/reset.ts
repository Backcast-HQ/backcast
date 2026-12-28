// Forgot your password (ADR 0065): a link sets a new one, once. It ends every sign-in of every kind,
// and never signs anyone in itself: opening a link somebody sent must not put a person in the
// sender's account.
import {
  accounts,
  auditSummary,
  confirmAddress,
  endSignIns,
  leftBehind,
  lockAccount,
  passwordResetFor,
  recordAccountChange,
  sendPasswordReset,
  spendPasswordReset,
  takeOver,
  users,
  withdrawPasswordReset,
  type AccountLog,
  type LeftBehind,
  type LockedAccount,
  type Revoked,
  type ScopedTx,
  type SocialWay,
} from "@backcast/db";
import { and, eq } from "drizzle-orm";
import {
  PASSWORD,
  passwordProblem,
  takesOver,
  type AccountDeps,
  type PasswordProblem,
} from "./account.ts";

/** What the page behind a link shows whoever has it. */
export interface ResetView {
  email: string;
  /** What the new password will end, by name; null when it ends only sign-ins. */
  takeOver: LeftBehind | null;
  /** Ways in that go with the old password, since their provider never vouched for the address. */
  removes: SocialWay[];
}

export type ResetOutcome =
  | { ok: true; email: string; tookOver: Revoked | null; removed: SocialWay[] }
  /** `expired`: run out, used or never one. */
  | { ok: false; reason: "expired" | PasswordProblem };

export interface PasswordResets {
  /**
   * A link's token to mail to an address, null when it has no account, or `enough` when three that
   * work have been sent already. Call it only once the request has been answered: how long it takes,
   * and whether anything is mailed, says which.
   */
  request(email: string): Promise<{ email: string; token: string } | "enough" | null>;
  /** Takes back one that couldn't be emailed after all, so it doesn't count. */
  withdraw(token: string): Promise<void>;
  /** What a link is for. Uses nothing up. Null when it isn't good any more. */
  view(token: string): Promise<ResetView | null>;
  /**
   * Sets the new password. With a mailed link to an address never confirmed, its owner takes the
   * account over, but for the keys and links in `keep` that they recognized.
   */
  reset(
    token: string,
    password: string,
    keep: ReadonlySet<string>,
    headers: Headers,
  ): Promise<ResetOutcome>;
}

interface ResetDeps extends AccountDeps {
  hash: (password: string) => Promise<string>;
}

/** Sets an account's password, its first or a new one, as Better Auth keeps it. */
export async function savePassword(tx: ScopedTx, userId: string, hash: string): Promise<void> {
  const changed = await tx
    .update(accounts)
    .set({ password: hash, updatedAt: new Date() })
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, PASSWORD)));
  if (changed.rowCount) return;
  await tx.insert(accounts).values({
    userId,
    providerId: PASSWORD,
    accountId: userId,
    password: hash,
    updatedAt: new Date(),
  });
}

/** The ways someone has in whose provider never vouched for the address. */
export async function unvouchedWays(
  db: Pick<ScopedTx, "select">,
  userId: string,
): Promise<SocialWay[]> {
  const rows = await db
    .select({ provider: accounts.providerId })
    .from(accounts)
    .where(isUnvouched(userId));
  return [...new Set(rows.map(wayIn))];
}

const isUnvouched = (userId: string) =>
  and(eq(accounts.userId, userId), eq(accounts.unvouched, true));
const wayIn = ({ provider }: { provider: string }) => provider as SocialWay;

/**
 * Takes away each Microsoft (or Google) sign-in whose provider never vouched for the address, with the
 * password that's being replaced: whoever had that, or the mailbox, for a moment could have added it
 * (ADR 0065). Returns which, to tell the person.
 */
export async function dropUnvouched(
  tx: ScopedTx,
  account: LockedAccount,
  log: AccountLog,
): Promise<SocialWay[]> {
  const gone = await tx
    .delete(accounts)
    .where(isUnvouched(account.id))
    .returning({ provider: accounts.providerId });
  const removed = [...new Set(gone.map(wayIn))];
  for (const way of removed) {
    const summary = auditSummary("auth.way_removed", way);
    await recordAccountChange(tx, account, log, "auth.way_removed", summary);
  }
  return removed;
}

export function passwordResets(deps: ResetDeps): PasswordResets {
  const { db } = deps;
  const takes = async (
    tx: Pick<ScopedTx, "$count">,
    user: { id: string; confirmed: boolean; madeByProvider: boolean },
  ) => takesOver(user, await tx.$count(accounts, eq(accounts.userId, user.id)));

  return {
    async request(email) {
      const made = await sendPasswordReset(db, email);
      return made === null || made === "enough" ? made : { email: made.email, token: made.token };
    },

    withdraw: (token) => withdrawPasswordReset(db, token),

    async view(token) {
      const link = await passwordResetFor(db, token);
      if (!link) return null;
      const [user] = await db
        .select({
          id: users.id,
          email: users.email,
          confirmed: users.emailVerified,
          madeByProvider: users.madeByProvider,
        })
        .from(users)
        .where(eq(users.id, link.userId));
      if (!user) return null;
      const ends = link.mailed && (await takes(db, user));
      if (ends) {
        return { email: user.email, takeOver: await leftBehind(db, user.id), removes: [] };
      }
      return { email: user.email, takeOver: null, removes: await unvouchedWays(db, user.id) };
    },

    async reset(token, password, keep, headers) {
      const problem = passwordProblem(password);
      if (problem) return { ok: false, reason: problem };
      // Before anything slow: a link that isn't one costs a lookup.
      const link = await passwordResetFor(db, token);
      if (!link) return { ok: false, reason: "expired" };
      const hash = await deps.hash(password);
      type Done = {
        account: LockedAccount;
        tookOver: Revoked | null;
        removed: SocialWay[];
      };
      const done = await deps.change<Done | null>(link.userId, headers, async (tx, log) => {
        const account = await lockAccount(tx, { userId: link.userId });
        if (!account || !(await spendPasswordReset(tx, token))) return null;
        const { id } = account;
        let tookOver: Revoked | null = null;
        if (link.mailed) {
          if (await takes(tx, account)) tookOver = await takeOver(tx, account, keep, log);
          await confirmAddress(tx, id);
        }
        const removed = await dropUnvouched(tx, account, log);
        await endSignIns(tx, id);
        await savePassword(tx, id, hash);
        const summary = auditSummary("auth.password_changed", link.mailed ? "reset" : "operator");
        await recordAccountChange(tx, account, log, "auth.password_changed", summary);
        return { account, tookOver, removed };
      });
      if (!done) return { ok: false, reason: "expired" };
      const { account, tookOver, removed } = done;
      const revoked = tookOver ? { revoked: tookOver } : {};
      const change = { type: "password_reset", way: "password", removed, headers } as const;
      deps.tell({ ...change, user: account, ...revoked });
      return { ok: true, email: account.email, tookOver, removed };
    },
  };
}
