// Google and Microsoft sign-ins waiting for something more (ADR 0065, migration 0130): kept fifteen
// minutes, used once, and only by the browser whose cookie holds the token. Runs as backcast_system.
import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { hashToken, isToken, newToken } from "./one-time-tokens.ts";
import { heldSignIns } from "./schema/held-sign-ins.ts";

/** How long one waits. */
export const HELD_SIGN_IN_SECONDS = 15 * 60;
/** Wrong passwords that end one. */
export const HELD_SIGN_IN_TRIES = 5;

export type SocialWay = "google" | "microsoft";

/** What a provider said about whoever came back from it. */
export interface HeldSignIn {
  provider: SocialWay;
  /** The provider's own id for the person. */
  accountId: string;
  email: string;
  /** The name it gave, or null. */
  name: string | null;
  /** The provider vouches for the address: the sign-in is the address's owner's own. */
  providerVouched: boolean;
  /**
   * Whose the address is has been shown, by that or by opening a mailed link. The link says only that
   * someone read the mailbox, so what it joins stays marked (accounts.unvouched).
   */
  proven: boolean;
  returnPath: string;
}

type Runner = Pick<NodePgDatabase, "select" | "insert" | "update" | "delete">;

const h = heldSignIns;
const columns = {
  provider: h.providerId,
  accountId: h.accountId,
  email: h.email,
  name: h.name,
  providerVouched: h.providerVouched,
  proven: h.proven,
  returnPath: h.returnPath,
};
/** The one a token names, while it can still be used. */
const live = (token: string) =>
  and(
    eq(h.tokenHash, hashToken(token)),
    sql`${h.expiresAt} > now()`,
    lt(h.wrongPasswords, HELD_SIGN_IN_TRIES),
  );

/** Keeps a sign-in, and returns the token for the browser's cookie: the only time it exists here. */
export async function holdSignIn(db: Runner, held: Omit<HeldSignIn, "proven">): Promise<string> {
  // Ones that ran out, which nothing else sweeps. It waits for none that's held, so it can't be what a
  // new password for the address, ending its own, waits for in turn.
  const out = db
    .select({ tokenHash: h.tokenHash })
    .from(h)
    .where(lt(h.expiresAt, sql`now()`))
    .for("update", { skipLocked: true });
  await db.delete(h).where(inArray(h.tokenHash, out));
  const token = newToken();
  await db.insert(h).values({
    tokenHash: hashToken(token),
    providerId: held.provider,
    accountId: held.accountId,
    email: held.email.toLowerCase(),
    name: held.name?.slice(0, 200) || null,
    providerVouched: held.providerVouched,
    proven: held.providerVouched,
    returnPath: held.returnPath,
    expiresAt: sql`now() + make_interval(secs => ${HELD_SIGN_IN_SECONDS})`,
  });
  return token;
}

/** The sign-in a browser's token names, or null: unknown, run out or used, never saying which. */
export async function heldSignIn(db: Runner, token: string): Promise<HeldSignIn | null> {
  if (!isToken(token)) return null;
  const [row] = await db.select(columns).from(h).where(live(token));
  return row ?? null;
}

/**
 * Counts a password attempt before it's checked, so any number at once get HELD_SIGN_IN_TRIES
 * between them. Null when there are none left, or no such sign-in.
 */
export async function tryHeldPassword(db: Runner, token: string): Promise<HeldSignIn | null> {
  if (!isToken(token)) return null;
  const [row] = await db
    .update(h)
    .set({ wrongPasswords: sql`${h.wrongPasswords} + 1` })
    .where(live(token))
    .returning(columns);
  return row ?? null;
}

/**
 * Makes the token for a link mailed to a held sign-in's address, in place of any before it. Null
 * when there's no such sign-in, or its address has been proven already.
 */
export async function heldSignInLink(db: Runner, token: string): Promise<string | null> {
  if (!isToken(token)) return null;
  const link = newToken();
  const done = await db
    .update(h)
    .set({ linkHash: hashToken(link) })
    .where(and(live(token), eq(h.proven, false)));
  return done.rowCount === 1 ? link : null;
}

/**
 * Follows a mailed link in the browser that asked for it: the address is proven. The
 * link works once, and false anywhere else, so its owner opening one somebody else asked for does
 * nothing.
 */
export async function followHeldLink(db: Runner, token: string, link: string): Promise<boolean> {
  if (!isToken(token) || !isToken(link)) return false;
  const done = await db
    .update(h)
    .set({ proven: true, linkHash: null })
    .where(and(live(token), isNotNull(h.linkHash), eq(h.linkHash, hashToken(link))));
  return done.rowCount === 1;
}

/** Uses a held sign-in up, in the transaction that acts on it. Null when it's gone; of two, one wins. */
export async function spendHeldSignIn(tx: Runner, token: string): Promise<HeldSignIn | null> {
  if (!isToken(token)) return null;
  const [row] = await tx
    .delete(h)
    // The try being spent is counted already (tryHeldPassword), so the last one still gets here.
    .where(and(eq(h.tokenHash, hashToken(token)), sql`${h.expiresAt} > now()`))
    .returning(columns);
  return row ?? null;
}
