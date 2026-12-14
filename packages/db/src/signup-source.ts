// Where a person's sign-up came from (migration 0073): the first-touch UTM parameters on the
// sign-up page's URL. @backcast/auth writes it as the account is made; nothing in the app shows it.
import { cleanSignupSource, type SignupSource } from "@backcast/core/signup-source";
import { eq } from "drizzle-orm";
import type pg from "pg";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

export type { SignupSource } from "@backcast/core/signup-source";

/**
 * Stores a new account's sign-up source, as backcast_system. Only the known keys are kept, each
 * cleaned again here, and only while the account has none: the first touch wins. True when this
 * call wrote it.
 */
export async function recordSignupSource(
  db: Pick<pg.Pool, "query">,
  userId: string,
  source: unknown,
): Promise<boolean> {
  const clean = cleanSignupSource(source);
  if (!clean) return false;
  const { rowCount } = await db.query(
    "update users set signup_source = $1::jsonb where id = $2 and signup_source is null",
    [JSON.stringify(clean), userId],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Where the person's sign-up came from: `{ utm_source?, utm_medium?, utm_campaign? }` with at least
 * one key, or null when it had none, they signed up before it was recorded, or there's no such
 * person.
 *
 * A stable contract: a host calls it as backcast_system, which sees every user. Call it only as
 * backcast_system: under backcast_app the users table's policies show a person's row to the
 * members of their workspaces too, and the app never shows anyone this.
 * `tx` is anything that can select: a transaction or a database. Keep its name, arguments and
 * result as they are; add to the result only in ways that don't break a caller.
 */
export async function signupSource(
  tx: Pick<ScopedTx, "select">,
  userId: string,
): Promise<SignupSource | null> {
  const [row] = await tx
    .select({ source: users.signupSource })
    .from(users)
    .where(eq(users.id, userId));
  return cleanSignupSource(row?.source ?? null);
}
