// Links that set a new password (ADR 0065, migration 0131): good once, for half an hour. Runs as
// backcast_system. What a new password changes is in packages/auth (reset.ts).
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { passwordResets } from "./schema/password-resets.ts";
import { users } from "./schema/tenancy.ts";
import { retryDeadlock } from "./team.ts";
import type { ScopedTx } from "./tenant.ts";

/** How long a link works. */
export const PASSWORD_RESET_MINUTES = 30;

/** The page the link opens. The token goes in its fragment, which browsers send to no server. */
export const PASSWORD_RESET_PATH = "/reset-password";

type Runner = Pick<NodePgDatabase, "select" | "insert" | "delete">;

/** What a link's token is for. */
export interface PasswordReset {
  userId: string;
  /** It was mailed to the account's address, so whoever has it has shown the address is theirs. */
  mailed: boolean;
}

/** The link for a token, on an install's address. */
export function passwordResetUrl(baseURL: string, token: string): string {
  return `${baseURL.replace(/(?<!\/)\/+$/, "")}${PASSWORD_RESET_PATH}#${token}`;
}

/** Links one address is sent while they all still work. */
export const PASSWORD_RESET_LINKS = 3;
/** Times the account page may end links that still work, in the half hour one lasts. */
export const PASSWORD_RESET_ENDS = 4;
/**
 * Links one address is sent in half an hour, whatever happens to them. The two above keep an address
 * under it by themselves: a link sent lately either works still, and there are three of those at most,
 * or was ended by one of four changes, which ended three each at most. So this never holds back
 * a link while fewer than three work.
 */
export const PASSWORD_RESET_MAILS = PASSWORD_RESET_LINKS * (PASSWORD_RESET_ENDS + 1);

const r = passwordResets;
const working = and(isNull(r.endedAt), sql`${r.expiresAt} > now()`);

async function make(
  db: Runner,
  user: { id: string; email: string; name: string | null },
  kind: { mailed: boolean; sent: boolean },
) {
  const token = newToken();
  await db.insert(r).values({
    tokenHash: hashToken(token),
    userId: user.id,
    ...kind,
    expiresAt: sql`now() + make_interval(mins => ${PASSWORD_RESET_MINUTES})`,
  });
  return { token, email: user.email, name: user.name || null };
}

/**
 * Ones that ran out, which nothing else sweeps. On its own, never in a transaction that goes on to hold
 * the account: a reset holds the account first and these after. It waits for none that's held.
 */
async function sweep(db: Runner): Promise<void> {
  const out = db
    .select({ tokenHash: r.tokenHash })
    .from(r)
    .where(lt(r.expiresAt, sql`now()`))
    .for("update", { skipLocked: true });
  await db.delete(r).where(inArray(r.tokenHash, out));
}

const findUser = (db: Runner, email: string) =>
  db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()));

/**
 * Makes a link's token for the account at an address: the only time it exists here. Null when there's
 * no such account, which only the server's operator may be told. An earlier link keeps working, or
 * anyone could end the owner's by asking again. For one to email, sendPasswordReset.
 */
export async function issuePasswordReset(
  db: Runner,
  email: string,
  { mailed }: { mailed: boolean },
): Promise<{ token: string; email: string; name: string | null } | null> {
  await sweep(db);
  const [user] = await findUser(db, email);
  return user ? make(db, user, { mailed, sent: false }) : null;
}

/**
 * Makes one to email to an address. `enough` when it isn't to be sent another: three that work are in
 * its mailbox already. Null when there's no such account. Neither is for whoever asked.
 */
export async function sendPasswordReset(
  db: NodePgDatabase,
  email: string,
): Promise<{ token: string; email: string; name: string | null } | "enough" | null> {
  await sweep(db);
  const ask = async (tx: ScopedTx) => {
    // Held, so several at once are counted one after another, and none beside a change that ends them.
    const [user] = await findUser(tx, email).for("no key update");
    if (!user) return null;
    const sent = and(eq(r.userId, user.id), eq(r.sent, true));
    if ((await tx.$count(r, and(sent, working))) >= PASSWORD_RESET_LINKS) return "enough";
    if ((await tx.$count(r, sent)) >= PASSWORD_RESET_MAILS) return "enough";
    return make(tx, user, { mailed: true, sent: true });
  };
  // Whoever asked has been told one is on its way, so nobody sees it fail.
  return retryDeadlock(() => db.transaction(ask));
}

/** Takes a link back that couldn't be emailed after all, so it doesn't count. */
export async function withdrawPasswordReset(db: Runner, token: string): Promise<void> {
  if (isToken(token)) await db.delete(r).where(eq(r.tokenHash, hashToken(token)));
}

/**
 * Ends someone's links for a change they made while signed in, whose account the caller holds
 * (lockAccount). False, and none ended, when that has happened too often lately. Whoever knows the
 * password could otherwise go on ending the owner's links as fast as the owner asks for them.
 */
export async function endPasswordResets(tx: ScopedTx, userId: string): Promise<boolean> {
  const theirs = and(eq(r.userId, userId), sql`${r.expiresAt} > now()`);
  if ((await tx.$count(r, and(theirs, working))) === 0) return true;
  const [ends] = await tx
    .select({ n: sql<number>`count(distinct ${r.endedAt})::int` })
    .from(r)
    .where(theirs);
  if ((ends?.n ?? 0) >= PASSWORD_RESET_ENDS) return false;
  await tx
    .update(r)
    .set({ endedAt: sql`now()` })
    .where(and(theirs, working));
  return true;
}

const live = (token: string) => and(eq(r.tokenHash, hashToken(token)), working);
const columns = { userId: passwordResets.userId, mailed: passwordResets.mailed };

/** What a token is for, without using it up. Null: unknown, run out or used, never saying which. */
export async function passwordResetFor(db: Runner, token: string): Promise<PasswordReset | null> {
  if (!isToken(token)) return null;
  const [row] = await db.select(columns).from(passwordResets).where(live(token));
  return row ?? null;
}

/**
 * Uses a token up, in the transaction that sets the password, which holds the account's row
 * (lockAccount): of two at once, one wins.
 */
export async function spendPasswordReset(tx: Runner, token: string): Promise<PasswordReset | null> {
  if (!isToken(token)) return null;
  const [row] = await tx.delete(passwordResets).where(live(token)).returning(columns);
  return row ?? null;
}
