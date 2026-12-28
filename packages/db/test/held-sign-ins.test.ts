// Held sign-ins (ADR 0065, migration 0130): found only by the browser's token, used once, and gone
// after fifteen minutes or five wrong passwords. packages/auth tests what's done with them.
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  followHeldLink,
  HELD_SIGN_IN_TRIES,
  heldSignIn,
  heldSignInLink,
  holdSignIn,
  newToken,
  spendHeldSignIn,
  tryHeldPassword,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

/** Fails soon, rather than for as long as a lock is held, when it waits. */
const soon = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error("it waited")), 5_000)),
  ]);

describe.runIf(adminUrl)("held sign-ins", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let pool: pg.Pool;
  let system: ReturnType<typeof drizzle>;
  const said = {
    provider: "microsoft",
    accountId: "ms-1",
    email: "ada@example.com",
    name: "Ada",
    providerVouched: false,
    returnPath: "/w/home",
  } as const;
  /** What comes back: not proven until something shows whose the address is. */
  const kept = { ...said, proven: false };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_held_store");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    pool = new pg.Pool({ connectionString: db.systemUrl, max: 4 });
    system = drizzle(pool);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(() => admin.query("delete from held_sign_ins"));

  it("gives back what the provider said, to its own token and once", async () => {
    const token = await holdSignIn(system, { ...said, email: "Ada@Example.com" });
    expect(await heldSignIn(system, token)).toEqual(kept);
    expect(await heldSignIn(system, newToken())).toBeNull();
    const both = await Promise.all([
      spendHeldSignIn(system, token),
      spendHeldSignIn(system, token),
    ]);
    expect(both.filter(Boolean)).toEqual([kept]);
    expect(await heldSignIn(system, token)).toBeNull();
  });

  it("sweeps ones that ran out, but waits for none that's held", async () => {
    await holdSignIn(system, said);
    await holdSignIn(system, said);
    await admin.query(
      "update held_sign_ins set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'",
    );
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("select 1 from held_sign_ins limit 1 for update");
      // As a new password for the address holds them.
      const token = await soon(holdSignIn(system, said));
      expect(await heldSignIn(system, token)).toEqual(kept);
      expect((await admin.query("select 1 from held_sign_ins")).rowCount).toBe(2);
    } finally {
      await other.query("rollback");
      other.release();
    }
  });

  it("counts tries before they're checked, and the last one can still be the right one", async () => {
    const token = await holdSignIn(system, said);
    const tries = await Promise.all(
      Array.from({ length: HELD_SIGN_IN_TRIES + 3 }, () => tryHeldPassword(system, token)),
    );
    expect(tries.filter(Boolean)).toHaveLength(HELD_SIGN_IN_TRIES);
    expect(await heldSignIn(system, token)).toBeNull();
    expect(await spendHeldSignIn(system, token)).toEqual(kept);
  });

  it("takes only the newest mailed link, once, with the browser's token", async () => {
    const token = await holdSignIn(system, said);
    const other = await holdSignIn(system, said);
    const old = (await heldSignInLink(system, token)) ?? "";
    const link = (await heldSignInLink(system, token)) ?? "";
    expect(await followHeldLink(system, token, old)).toBe(false);
    expect(await followHeldLink(system, other, link)).toBe(false);
    expect(await followHeldLink(system, token, link)).toBe(true);
    expect(await followHeldLink(system, token, link)).toBe(false);
    // The address is proven. The provider still hasn't vouched for it.
    expect(await heldSignIn(system, token)).toEqual({ ...kept, proven: true });
    // Nothing left to prove.
    expect(await heldSignInLink(system, token)).toBeNull();
  });

  it("does nothing with one that has run out, and the next one sweeps it", async () => {
    const token = await holdSignIn(system, said);
    const link = (await heldSignInLink(system, token)) ?? "";
    await admin.query(
      `update held_sign_ins set created_at = now() - interval '15 minutes 1 second',
         expires_at = now() - interval '1 second'`,
    );
    expect(await heldSignIn(system, token)).toBeNull();
    expect(await tryHeldPassword(system, token)).toBeNull();
    expect(await followHeldLink(system, token, link)).toBe(false);
    expect(await spendHeldSignIn(system, token)).toBeNull();
    await holdSignIn(system, said);
    expect((await admin.query("select 1 from held_sign_ins")).rowCount).toBe(1);
  });
});
