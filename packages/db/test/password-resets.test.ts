// How many links that set a new password one address gets (ADR 0065): enough that its owner always has
// one that works, and never more than so many, whoever asks and whoever keeps ending them.
import { randomUUID } from "node:crypto";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  endPasswordResets,
  issuePasswordReset,
  lockAccount,
  passwordResetFor,
  sendPasswordReset,
  withdrawPasswordReset,
} from "../src/index.ts";
import { PASSWORD_RESET_ENDS, PASSWORD_RESET_MAILS } from "../src/password-resets.ts";
import { adminUrl, deadlockOnce, migratedDatabase } from "./support.ts";

const ADA = "ada@example.com";

/** Fails soon, rather than for as long as a lock is held, when it waits. */
const soon = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error("it waited")), 5_000)),
  ]);

describe.runIf(adminUrl)("links that set a new password", () => {
  let dbase: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: NodePgDatabase;
  const ada = randomUUID();

  beforeAll(async () => {
    dbase = await migratedDatabase("backcast_password_resets");
    admin = new pg.Client({ connectionString: dbase.url });
    await admin.connect();
    pool = new pg.Pool({ connectionString: dbase.systemUrl, max: 8 });
    db = drizzle(pool);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.end();
    await dbase?.drop();
  });
  beforeEach(async () => {
    await admin.query("delete from users");
    await admin.query("insert into users (id, email) values ($1, $2)", [ada, ADA]);
  });

  const send = async () => {
    const made = await sendPasswordReset(db, ADA);
    return made && made !== "enough" ? made.token : null;
  };
  /** A change on the account page. */
  const end = () =>
    db.transaction(async (tx) => {
      await lockAccount(tx, { userId: ada });
      return endPasswordResets(tx, ada);
    });
  const pass = (minutes: number) =>
    admin.query(
      `update password_resets set created_at = created_at - make_interval(mins => $1),
         expires_at = expires_at - make_interval(mins => $1),
         ended_at = ended_at - make_interval(mins => $1)`,
      [minutes],
    );

  it("still makes one when Postgres ends the first try in a deadlock", async () => {
    const deadlock = await deadlockOnce(admin, "insert", "password_resets");
    try {
      const token = await send();
      expect(await deadlock.writes()).toBe(2);
      expect(await passwordResetFor(db, token ?? "")).toMatchObject({ mailed: true });
    } finally {
      await deadlock.end();
    }
    // The first try left none behind to count.
    expect((await admin.query("select 1 from password_resets")).rowCount).toBe(1);
  });

  it("sends three that work, however many ask at once, and another when they run out", async () => {
    const got = (await Promise.all(Array.from({ length: 12 }, send))).filter((t) => t !== null);
    expect(got).toHaveLength(3);
    for (const token of got)
      expect(await passwordResetFor(db, token)).toMatchObject({ mailed: true });
    expect(await sendPasswordReset(db, ADA)).toBe("enough");
    await pass(30);
    expect(await send()).not.toBeNull();
    expect(await sendPasswordReset(db, "nobody@example.com")).toBeNull();
  });

  it("waits for a reset under way with nothing in its hands that the reset needs", async () => {
    await issuePasswordReset(db, ADA, { mailed: false });
    await pass(31);
    // As a reset does: the account first, and then every link there is, the one that ran out too.
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("select 1 from users where id = $1 for update", [ada]);
      const sending = sendPasswordReset(db, ADA);
      sending.catch(() => undefined);
      for (;;) {
        const { rowCount } = await admin.query(
          "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (rowCount) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await other.query("delete from password_resets where user_id = $1", [ada]);
      await other.query("commit");
      expect(await sending).toMatchObject({ email: ADA });
    } finally {
      await other.query("rollback");
      other.release();
    }
  });

  it("sweeps links that ran out, but waits for none that's held", async () => {
    await issuePasswordReset(db, ADA, { mailed: false });
    await issuePasswordReset(db, ADA, { mailed: false });
    await pass(31);
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("select 1 from password_resets limit 1 for update");
      expect(await soon(sendPasswordReset(db, ADA))).toMatchObject({ email: ADA });
      const left = await admin.query("select 1 from password_resets where expires_at < now()");
      expect(left.rowCount).toBe(1);
    } finally {
      await other.query("rollback");
      other.release();
    }
  });

  it("counts only the ones still working: not ones ended, or that never went", async () => {
    const [first] = [await send(), await send(), await send()];
    await withdrawPasswordReset(db, first ?? "");
    expect(await send()).not.toBeNull();
    expect(await send()).toBeNull();
    expect(await end()).toBe(true);
    expect([await send(), await send(), await send(), await send()].filter(Boolean)).toHaveLength(
      3,
    );
    // The operator's and a confirmation page's aren't emailed, so they take none of its places.
    await end();
    for (let i = 0; i < 5; i++) await issuePasswordReset(db, ADA, { mailed: i % 2 === 0 });
    expect(await send()).not.toBeNull();
  });

  it("lets a change end them only so often, the operator's too, and any number with none to end", async () => {
    for (let i = 0; i < 20; i++) expect(await end()).toBe(true);
    for (let i = 0; i < PASSWORD_RESET_ENDS; i++) {
      const link = await issuePasswordReset(db, ADA, { mailed: false });
      expect(await end()).toBe(true);
      expect(await passwordResetFor(db, link?.token ?? "")).toBeNull();
    }
    const link = await issuePasswordReset(db, ADA, { mailed: false });
    expect(await end()).toBe(false);
    expect(await passwordResetFor(db, link?.token ?? "")).toMatchObject({ mailed: false });
  });

  it("always leaves the owner one that works, and never sends more than so many", async () => {
    // Three hours, a minute at a time. Someone who knows the password asks and ends as they like.
    let seed = 7;
    const chance = (p: number) => (seed = (seed * 48271) % 2147483647) / 2147483647 < p;
    const sentAt: number[] = [];
    const working: string[] = [];
    const ask = async (minute: number) => {
      const token = await send();
      if (!token) return;
      sentAt.push(minute);
      working.push(token);
    };
    let refused = 0;
    for (let minute = 0; minute < 180; minute++) {
      for (let i = 0; i < 4; i++) if (chance(0.7)) await ask(minute);
      if (chance(0.6) && !(await end())) refused++;
      // The owner asks, and opens the newest one that's in their mailbox.
      await ask(minute);
      let opens = false;
      for (const token of working.slice(-3)) {
        opens ||= (await passwordResetFor(db, token)) !== null;
      }
      expect(opens, `minute ${minute}`).toBe(true);
      const lately = sentAt.filter((at) => at > minute - 30).length;
      expect(lately).toBeLessThanOrEqual(PASSWORD_RESET_MAILS);
      await pass(1);
    }
    expect(refused).toBeGreaterThan(10);
    expect(sentAt.length).toBeGreaterThan(PASSWORD_RESET_MAILS);
  }, 60_000);
});
