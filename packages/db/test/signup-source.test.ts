// Where a sign-up came from (migration 0073): recordSignupSource keeps the first touch, and
// signupSource reads it as backcast_system for any user, and under backcast_app only where the
// users table's policies allow.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  memberships,
  recordSignupSource,
  signupSource,
  users,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("signupSource", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  let systemPool: pg.Pool;
  const sourced = randomUUID();
  const unsourced = randomUUID();
  const stranger = randomUUID();
  const ws = randomUUID();

  const stored = async (id: string) =>
    (
      await admin.query<{ source: unknown }>(
        "select signup_source as source from users where id = $1",
        [id],
      )
    ).rows[0]?.source;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_signup_source");
    conn = connect(db.appUrl, { max: 2 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    systemPool = new pg.Pool({ connectionString: db.systemUrl, max: 2 });
    for (const [id, email] of [
      [sourced, "sourced@example.com"],
      [unsourced, "unsourced@example.com"],
      [stranger, "stranger@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "w", slug: `src-${ws.slice(0, 8)}` });
      await tx.insert(memberships).values({ workspaceId: ws, userId: sourced, role: "owner" });
    });
  });

  afterAll(async () => {
    await systemPool?.end();
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("records the first touch only, as backcast_system, cleaned again", async () => {
    expect(
      await recordSignupSource(systemPool, sourced, {
        utm_source: " news ",
        utm_medium: "",
        utm_term: "dropped",
        utm_campaign: "c".repeat(300),
      }),
    ).toBe(true);
    expect(await stored(sourced)).toEqual({ utm_source: "news", utm_campaign: "c".repeat(200) });
    // A later touch changes nothing.
    expect(await recordSignupSource(systemPool, sourced, { utm_source: "later" })).toBe(false);
    expect(await stored(sourced)).toEqual({ utm_source: "news", utm_campaign: "c".repeat(200) });
    // Nothing usable: nothing written, and null stays null.
    expect(await recordSignupSource(systemPool, unsourced, { utm_term: "x" })).toBe(false);
    expect(await recordSignupSource(systemPool, unsourced, null)).toBe(false);
    expect(await stored(unsourced)).toBeNull();
  });

  it("reads any user's source as backcast_system, and null for none or no one", async () => {
    const system = drizzle(systemPool);
    expect(await signupSource(system, sourced)).toEqual({
      utm_source: "news",
      utm_campaign: "c".repeat(200),
    });
    expect(await system.transaction((tx) => signupSource(tx, sourced))).toMatchObject({
      utm_source: "news",
    });
    expect(await signupSource(system, unsourced)).toBeNull();
    expect(await signupSource(system, randomUUID())).toBeNull();
  });

  it("under backcast_app, sees only the rows the users table's policies show", async () => {
    // Their own row.
    expect(await conn.tenant.withUser(sourced, (tx) => signupSource(tx, sourced))).toMatchObject({
      utm_source: "news",
    });
    // A member of the same workspace can read it through the users policies, which is why only
    // backcast_system should call it.
    expect(await conn.tenant.withWorkspace(ws, (tx) => signupSource(tx, sourced))).toMatchObject({
      utm_source: "news",
    });
    // Someone else's, who shares no workspace with them: nothing.
    expect(await conn.tenant.withUser(stranger, (tx) => signupSource(tx, sourced))).toBeNull();
    // With no user or workspace set, nothing at all.
    const pool = new pg.Pool({ connectionString: db.appUrl, max: 1 });
    try {
      expect(await signupSource(drizzle(pool), sourced)).toBeNull();
    } finally {
      await pool.end();
    }
  });

  it("can't be written by backcast_app outside the person's own row", async () => {
    const appPool = new pg.Pool({ connectionString: db.appUrl, max: 1 });
    try {
      // No app.user_id: the self policy matches no row.
      expect(await recordSignupSource(appPool, unsourced, { utm_source: "x" })).toBe(false);
    } finally {
      await appPool.end();
    }
    expect(await stored(unsourced)).toBeNull();
  });
});
