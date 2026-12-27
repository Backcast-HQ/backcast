// The first account's one-time setup code (migration 0118), as backcast_system reaches it. While
// the install has no users the web app makes one at startup and prints it to its log; the first
// password sign-up must bring it (@backcast/auth). Only a SHA-256 of the code is kept.
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type pg from "pg";

/**
 * Crockford's base32: digits and capitals without I, L, O and U, so a code read off a log and
 * typed by hand has no look-alike characters to get wrong.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUPS = 5;
const GROUP_LENGTH = 5;
/** 25 characters of 5 bits each: 125 random bits. */
const LENGTH = GROUPS * GROUP_LENGTH;

/** A new code: five groups of five, such as `7K3QX-M2D9P-...`, from crypto randomness. */
export function generateSetupCode(): string {
  const chars = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]);
  const groups: string[] = [];
  for (let i = 0; i < LENGTH; i += GROUP_LENGTH) {
    groups.push(chars.slice(i, i + GROUP_LENGTH).join(""));
  }
  return groups.join("-");
}

/**
 * A code as typed, in its canonical form: capitals, without the hyphens or spaces, and with the
 * look-alikes Crockford's alphabet leaves out read as what they look like (I and L as 1, O as 0).
 * Null when it can't be a code at all.
 */
export function normalizeSetupCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (code.length !== LENGTH) return null;
  for (const char of code) if (!ALPHABET.includes(char)) return null;
  return code;
}

/** SHA-256 of a code's canonical form, hex: what the table keeps. */
function hashCode(canonical: string): string {
  return createHash("sha256").update(canonical).digest("hex");
}

type Db = Pick<pg.Pool, "query">;

/**
 * Makes a fresh code while the install has no users, keeps its hash in place of any earlier one,
 * and returns it: the only time the code exists in the clear. Null once anyone has an account,
 * when any code left over is deleted instead. Run as backcast_system.
 */
export async function issueSetupCode(db: Db): Promise<string | null> {
  const code = generateSetupCode();
  const canonical = normalizeSetupCode(code);
  if (!canonical) throw new Error("a generated setup code didn't normalize");
  const { rowCount } = await db.query(
    `insert into setup_code (id, code_hash, created_at)
     select 1, $1, now() where not exists (select 1 from users)
     on conflict (id) do update set code_hash = excluded.code_hash, created_at = excluded.created_at`,
    [hashCode(canonical)],
  );
  if ((rowCount ?? 0) > 0) return code;
  await clearSetupCode(db);
  return null;
}

/**
 * Whether `input` is the current setup code and the install still has no users, compared in
 * constant time. A code stops working the moment the first account exists, whether or not its row
 * has been deleted yet. Run as backcast_system, under the sign-up lock, so the check and the first
 * account's insert can't interleave with another sign-up's.
 */
export async function setupCodeMatches(db: Db, input: string): Promise<boolean> {
  const canonical = normalizeSetupCode(input);
  const { rows } = await db.query<{ code_hash: string }>(
    "select code_hash from setup_code where id = 1 and not exists (select 1 from users)",
  );
  const stored = rows[0]?.code_hash;
  if (!stored || !canonical) return false;
  return timingSafeEqual(Buffer.from(hashCode(canonical)), Buffer.from(stored));
}

/** Deletes the setup code once someone has an account: it can't be used again anyway. */
export async function clearSetupCode(db: Db): Promise<void> {
  await db.query("delete from setup_code where exists (select 1 from users)");
}
