// Whether a person has closed the first-login walkthrough (migration 0055): their own, read and
// written under app.user_id, and never anyone else's.
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  markWalkthroughSeen,
  users,
  walkthroughSeen,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("walkthrough seen", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  const ada = randomUUID();
  const ben = randomUUID();

  const seenAt = async (id: string): Promise<Date | null> => {
    const { rows } = await admin.query<{ at: Date | null }>(
      "select walkthrough_seen_at as at from users where id = $1",
      [id],
    );
    return rows[0]?.at ?? null;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_walkthrough");
    conn = connect(db.appUrl, { max: 2 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    for (const [id, email] of [
      [ada, "walk-ada@example.com"],
      [ben, "walk-ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
  });

  afterAll(async () => {
    await conn?.close();
    await admin?.end();
    await db?.drop();
  });

  it("starts unseen for a new account, and is marked once", async () => {
    expect(await walkthroughSeen(conn.tenant, ada)).toBe(false);
    expect(await markWalkthroughSeen(conn.tenant, ada)).toBe(true);
    const first = await seenAt(ada);
    expect(first).toBeInstanceOf(Date);
    expect(await walkthroughSeen(conn.tenant, ada)).toBe(true);
    // Closing it again, after opening it from the menu, keeps the first time.
    expect(await markWalkthroughSeen(conn.tenant, ada)).toBe(false);
    expect(await seenAt(ada)).toEqual(first);
    // Ben's is still his own.
    expect(await seenAt(ben)).toBeNull();
    expect(await walkthroughSeen(conn.tenant, ben)).toBe(false);
  });

  it("never reads or writes another person's, as the app role", async () => {
    // As Ben, Ada's row isn't there to read or change, whatever the query asks for.
    const read = await conn.tenant.withUser(ben, (tx) =>
      tx.select({ id: users.id }).from(users).where(eq(users.id, ada)),
    );
    expect(read).toEqual([]);
    await admin.query("update users set walkthrough_seen_at = null where id = $1", [ada]);
    const wrote = await conn.tenant.withUser(ben, (tx) =>
      tx
        .update(users)
        .set({ walkthroughSeenAt: sql`now()` })
        .where(and(eq(users.id, ada), isNull(users.walkthroughSeenAt)))
        .returning({ id: users.id }),
    );
    expect(wrote).toEqual([]);
    expect(await seenAt(ada)).toBeNull();
    // Someone who isn't there counts as having seen it, so nothing opens for a stale session.
    expect(await walkthroughSeen(conn.tenant, randomUUID())).toBe(true);
  });
});
