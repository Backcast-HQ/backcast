// When each member was last active (migration 0060): a signed-in request writes it at most once an
// hour, in the background, and never in another workspace; lastActive reads it as either role.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { forgetActivity, markActive, noteActive, settleActivity } from "../src/activity.ts";
import {
  ACTIVE_EVERY_MS,
  connect,
  lastActive,
  listMembers,
  memberships,
  TenantDatabase,
  users,
  withMember,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe("noteActive", () => {
  afterEach(() => forgetActivity());

  it("never throws, and never holds up its caller, when the write fails", async () => {
    let calls = 0;
    const failing = {
      withWorkspace: async () => {
        calls += 1;
        throw new Error("the database is down");
      },
    } as unknown as TenantDatabase;
    const ws = randomUUID();
    const user = randomUUID();
    expect(() => noteActive(failing, ws, user, 0)).not.toThrow();
    await settleActivity();
    // A failed write is tried again after a minute, not on every request.
    noteActive(failing, ws, user, 30_000);
    await settleActivity();
    expect(calls).toBe(1);
    noteActive(failing, ws, user, 61_000);
    await settleActivity();
    expect(calls).toBe(2);
  });

  it("returns before the write finishes", async () => {
    let finish: (at: Date) => void = () => undefined;
    let finished = false;
    const slow = {
      withWorkspace: () =>
        new Promise<Date>((resolve) => {
          finish = (at) => {
            finished = true;
            resolve(at);
          };
        }),
    } as unknown as TenantDatabase;
    noteActive(slow, randomUUID(), randomUUID(), 0);
    expect(finished).toBe(false);
    finish(new Date(0));
    await settleActivity();
    expect(finished).toBe(true);
  });

  it("waits at least a minute when this clock is ahead of the database's", async () => {
    let calls = 0;
    const tenant = {
      withWorkspace: async () => {
        calls += 1;
        return new Date(0);
      },
    } as unknown as TenantDatabase;
    const ws = randomUUID();
    const user = randomUUID();
    // Two hours ahead: the stored time an hour on is already past here.
    const ahead = 2 * ACTIVE_EVERY_MS;
    noteActive(tenant, ws, user, ahead);
    await settleActivity();
    noteActive(tenant, ws, user, ahead + 59_000);
    await settleActivity();
    expect(calls).toBe(1);
    noteActive(tenant, ws, user, ahead + 60_000);
    await settleActivity();
    expect(calls).toBe(2);
  });

  it("asks the database once an hour per person and workspace, from the time it found", async () => {
    let calls = 0;
    const at = new Date(10_000);
    const tenant = {
      withWorkspace: async () => {
        calls += 1;
        return at;
      },
    } as unknown as TenantDatabase;
    const ws = randomUUID();
    const user = randomUUID();
    noteActive(tenant, ws, user, 20_000);
    await settleActivity();
    noteActive(tenant, ws, user, 20_000 + 1);
    noteActive(tenant, ws, user, 10_000 + ACTIVE_EVERY_MS - 1);
    await settleActivity();
    expect(calls).toBe(1);
    // Someone else, or the same person in another workspace, is their own.
    noteActive(tenant, ws, randomUUID(), 20_000);
    noteActive(tenant, randomUUID(), user, 20_000);
    await settleActivity();
    expect(calls).toBe(3);
    // Due an hour after the time the database had, not after this process asked.
    noteActive(tenant, ws, user, 10_000 + ACTIVE_EVERY_MS);
    await settleActivity();
    expect(calls).toBe(4);
  });
});

describe.runIf(adminUrl)("last active", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  let systemPool: pg.Pool;
  const A = randomUUID();
  const B = randomUUID();
  const owner = randomUUID(); // owner of A, member of B
  const member = randomUUID(); // member of A
  const outsider = randomUUID(); // owner of B

  const activeAt = async (workspaceId: string, userId: string): Promise<Date | null> => {
    const { rows } = await admin.query<{ at: Date | null }>(
      "select last_active_at as at from memberships where workspace_id = $1 and user_id = $2",
      [workspaceId, userId],
    );
    return rows[0]?.at ?? null;
  };
  const setActiveAt = (workspaceId: string, userId: string, sqlTime: string) =>
    admin.query(
      `update memberships set last_active_at = ${sqlTime} where workspace_id = $1 and user_id = $2`,
      [workspaceId, userId],
    );
  /** A signed-in request: every page load, action and API call opens its workspace this way. */
  const request = async (userId: string, workspaceId: string) => {
    await withMember(conn.tenant, userId, workspaceId, async () => null, { active: true });
    await settleActivity();
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_activity");
    conn = connect(db.appUrl, { max: 4 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    systemPool = new pg.Pool({ connectionString: db.systemUrl, max: 1 });
    for (const [id, email] of [
      [owner, "active-owner@example.com"],
      [member, "active-member@example.com"],
      [outsider, "active-outsider@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, people] of [
      [
        A,
        [
          [owner, "owner"],
          [member, "member"],
        ],
      ],
      [
        B,
        [
          [outsider, "owner"],
          [owner, "member"],
        ],
      ],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `act-${ws.slice(0, 8)}` });
        for (const [userId, role] of people) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role });
        }
      });
    }
  });

  afterEach(() => forgetActivity());

  afterAll(async () => {
    await settleActivity();
    await systemPool?.end();
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("starts as not yet", async () => {
    expect(await activeAt(A, owner)).toBeNull();
    const members = await withMember(conn.tenant, member, A, (tx) => listMembers(tx));
    expect(members.map((m) => m.lastActiveAt)).toEqual([null, null]);
    await settleActivity();
  });

  it("is written by a signed-in request once within an hour, and not again", async () => {
    await setActiveAt(A, owner, "null");
    await request(owner, A);
    const first = await activeAt(A, owner);
    expect(first).toBeInstanceOf(Date);
    expect(Math.abs(Date.now() - (first as Date).getTime())).toBeLessThan(60_000);

    // The same process skips the database; another process (no memory of it) writes nothing.
    await request(owner, A);
    forgetActivity();
    await request(owner, A);
    expect(await activeAt(A, owner)).toEqual(first);

    // Only that person in that workspace.
    expect(await activeAt(B, owner)).toBeNull();
    expect(await activeAt(A, member)).toBeNull();
  });

  it("is written again once the last write is over an hour old", async () => {
    await setActiveAt(A, member, "now() - interval '59 minutes'");
    const recent = await activeAt(A, member);
    await request(member, A);
    expect(await activeAt(A, member)).toEqual(recent);

    await setActiveAt(A, member, "now() - interval '61 minutes'");
    forgetActivity();
    await request(member, A);
    const after = await activeAt(A, member);
    expect(Date.now() - (after as Date).getTime()).toBeLessThan(60_000);
  });

  it("writes nothing for a request that isn't the member's own, such as operate-as", async () => {
    await setActiveAt(B, outsider, "null");
    await withMember(conn.tenant, outsider, B, async () => null);
    await withMember(conn.tenant, outsider, B, async () => null, { active: false });
    await settleActivity();
    expect(await activeAt(B, outsider)).toBeNull();
  });

  it("writes nothing for someone who isn't a member", async () => {
    await expect(
      withMember(conn.tenant, outsider, A, async () => null, { active: true }),
    ).rejects.toThrow();
    await settleActivity();
    expect(await markActive(conn.tenant, A, outsider)).toBeNull();
    const { rows } = await admin.query("select 1 from memberships where user_id = $1", [outsider]);
    expect(rows).toHaveLength(1);
    expect(await activeAt(B, outsider)).toBeNull();
  });

  it("lists every member of the asked workspace and none of another's, as either role", async () => {
    await setActiveAt(A, owner, "'2026-12-01T10:00:00Z'");
    await setActiveAt(A, member, "null");
    await setActiveAt(B, outsider, "'2026-12-02T10:00:00Z'");
    const expected = [
      { userId: owner, lastActiveAt: new Date("2026-12-01T10:00:00Z") },
      { userId: member, lastActiveAt: null },
    ].sort((x, y) => x.userId.localeCompare(y.userId));

    // backcast_system sees every workspace, so the workspace id is what keeps B's out.
    const system = drizzle(systemPool);
    expect(await lastActive(system, A)).toEqual(expected);
    expect(await system.transaction((tx) => lastActive(tx, A))).toEqual(expected);

    // backcast_app inside A: RLS hides B even when asked for it.
    expect(await conn.tenant.withWorkspace(A, (tx) => lastActive(tx, A))).toEqual(expected);
    expect(await conn.tenant.withWorkspace(A, (tx) => lastActive(tx, B))).toEqual([]);
    // With no workspace set, nothing at all.
    const pool = new pg.Pool({ connectionString: db.appUrl, max: 1 });
    try {
      const bare = new TenantDatabase(drizzle(pool));
      expect(await bare.withUser(randomUUID(), (tx) => lastActive(tx, A))).toEqual([]);
    } finally {
      await pool.end();
    }
  });
});
