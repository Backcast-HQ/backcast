// Operate as (migration 0059, ADR 0030): a session starts only for a member, stores only hashes,
// its link opens once (even two at once), it dies at expiry and never renews, ending it is final,
// the host hears of each end at most once, the member's own sessions are never touched, and each
// workspace sees only its own sessions.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkOperateAsRequest,
  connect,
  listOperateAsSessions,
  newOperateAsToken,
  OperateAsRefusedError,
  startOperateAs,
  systemDatabase,
  type Connection,
  type OperateAsRequest,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const member = randomUUID();
const outsider = randomUUID();
const otherMember = randomUUID();
const PLUGIN = "test-host";

const request = (over: Partial<OperateAsRequest> = {}): OperateAsRequest => ({
  workspaceId: A,
  userId: member,
  staff: { name: "Sam Support", email: "sam@support.example" },
  reason: "Ticket 42: the overview looks empty",
  ...over,
});

describe("checkOperateAsRequest", () => {
  it("defaults to read only for 30 minutes, trimmed", () => {
    expect(
      checkOperateAsRequest(
        request({ staff: { name: "  Sam ", email: " sam@x.example " }, reason: " why " }),
      ),
    ).toEqual({
      workspaceId: A,
      userId: member,
      staff: { name: "Sam", email: "sam@x.example" },
      reason: "why",
      write: false,
      ttlMinutes: 30,
    });
  });

  it.each([
    ["a TTL over 30 minutes", { ttlMinutes: 31 }],
    ["a TTL under a minute", { ttlMinutes: 0 }],
    ["a fractional TTL", { ttlMinutes: 1.5 }],
    ["no staff name", { staff: { name: " ", email: "a@b.example" } }],
    ["a bad staff email", { staff: { name: "Sam", email: "sam" } }],
    ["no reason", { reason: "" }],
    ["a write that isn't a boolean", { write: "yes" as unknown as boolean }],
    ["a workspace that isn't a UUID", { workspaceId: "acme" }],
    ["a user that isn't a UUID", { userId: "1" }],
  ])("refuses %s", (_, over) => {
    expect(() => checkOperateAsRequest(request(over))).toThrow(OperateAsRefusedError);
  });
});

/** A query error whose database cause says `message` (the query builder wraps the cause). */
const refusedBy = (message: RegExp) => ({ cause: { message: expect.stringMatching(message) } });

describe.runIf(adminUrl)("operate as", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  const start = (over: Partial<OperateAsRequest> = {}) => {
    const req = request(over);
    return conn.tenant.withWorkspace(req.workspaceId, (tx) => startOperateAs(tx, PLUGIN, req));
  };
  /** Starts a session and opens its link: the cookie's token and the session. */
  const opened = async (over: Partial<OperateAsRequest> = {}) => {
    const started = await start(over);
    const cookie = newOperateAsToken();
    const active = await system.operateAs.redeem(started.linkToken, cookie);
    if (!active) throw new Error("the link didn't open");
    return { started, cookie, active };
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_operate_as");
    conn = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl, { max: 4 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      `insert into users (id, email, name) values ($1, 'member@example.com', 'Mina Member'),
         ($2, 'outsider@example.com', 'Otto'), ($3, 'other@example.com', null)`,
      [member, outsider, otherMember],
    );
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'opas-a'), ($2, 'B', 'opas-b')",
      [A, B],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role) values
         ($1, $3, 'member'), ($2, $4, 'owner'), ($1, $5, 'owner')`,
      [A, B, member, outsider, otherMember],
    );
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("starts a read-only session for a member, storing only hashes", async () => {
    const started = await start();
    expect(started).toMatchObject({
      workspaceId: A,
      workspaceSlug: "opas-a",
      userId: member,
      staff: { name: "Sam Support", email: "sam@support.example" },
      write: false,
      endedAt: null,
    });
    expect(started.linkToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const minutes = (started.expiresAt.getTime() - started.startedAt.getTime()) / 60_000;
    expect(minutes).toBe(30);
    expect((started.linkExpiresAt.getTime() - started.startedAt.getTime()) / 1000).toBe(120);
    const { rows } = await admin.query("select * from operate_as_sessions where id = $1", [
      started.sessionId,
    ]);
    expect(rows[0]).toMatchObject({ started_by: PLUGIN, reason: started.reason, write: false });
    expect(JSON.stringify(rows)).not.toContain(started.linkToken);
  });

  it("refuses someone who isn't a member, and a workspace that doesn't exist, alike", async () => {
    await expect(start({ userId: outsider })).rejects.toThrow(OperateAsRefusedError);
    await expect(start({ userId: randomUUID() })).rejects.toThrow(OperateAsRefusedError);
    const ghost = randomUUID();
    await expect(start({ workspaceId: ghost })).rejects.toThrow(OperateAsRefusedError);
  });

  it("refuses a TTL over 30 minutes in the table too", async () => {
    const { sessionId } = await start();
    await expect(
      admin.query(
        "update operate_as_sessions set expires_at = started_at + interval '31 minutes' where id = $1",
        [sessionId],
      ),
    ).rejects.toThrow(/operate_as_sessions_ttl/);
  });

  it("opens a link once, and gives the member, workspace and mode", async () => {
    const started = await start({ write: true });
    const cookie = newOperateAsToken();
    const active = await system.operateAs.redeem(started.linkToken, cookie, undefined, {
      ip: "203.0.113.7",
      userAgent: "Test Browser/1.0",
    });
    expect(active).toMatchObject({
      sessionId: started.sessionId,
      workspaceId: A,
      workspaceSlug: "opas-a",
      user: { id: member, email: "member@example.com", name: "Mina Member" },
      staff: { name: "Sam Support", email: "sam@support.example" },
      write: true,
    });
    expect(await system.operateAs.active(cookie)).toEqual(active);
    // Used: neither the same cookie nor a new one opens it again.
    expect(await system.operateAs.redeem(started.linkToken, newOperateAsToken())).toBeNull();
    expect(await system.operateAs.redeem(started.linkToken, cookie)).toBeNull();
    const { rows } = await admin.query("select * from operate_as_sessions where id = $1", [
      started.sessionId,
    ]);
    expect(JSON.stringify(rows)).not.toContain(cookie);
    // Where it was opened from is kept for the record.
    expect(rows[0]).toMatchObject({
      redeemed_ip: "203.0.113.7",
      redeemed_user_agent: "Test Browser/1.0",
    });
  });

  it("never lets a link outlive a session shorter than it", async () => {
    const started = await start({ ttlMinutes: 1 });
    expect(started.linkExpiresAt).toEqual(started.expiresAt);
    await expect(
      admin.query(
        "update operate_as_sessions set link_expires_at = expires_at + interval '1 second' where id = $1",
        [started.sessionId],
      ),
    ).rejects.toThrow(/operate_as_sessions_link/);
  });

  it("opens a link only on its own workspace's host, when asked to check", async () => {
    const { linkToken } = await start();
    expect(await system.operateAs.redeem(linkToken, newOperateAsToken(), "opas-b")).toBeNull();
    expect(await system.operateAs.redeem(linkToken, newOperateAsToken(), "opas-a")).toMatchObject({
      workspaceSlug: "opas-a",
    });
  });

  it("opens a link once when two redemptions race", async () => {
    for (let round = 0; round < 5; round++) {
      const { linkToken } = await start();
      const results = await Promise.all(
        Array.from({ length: 4 }, () => system.operateAs.redeem(linkToken, newOperateAsToken())),
      );
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    }
  });

  it("doesn't open a link after its two minutes, or for garbage", async () => {
    const { sessionId, linkToken } = await start();
    await admin.query(
      `update operate_as_sessions set started_at = started_at - interval '3 minutes',
         link_expires_at = link_expires_at - interval '3 minutes',
         expires_at = expires_at - interval '3 minutes' where id = $1`,
      [sessionId],
    );
    expect(await system.operateAs.redeem(linkToken, newOperateAsToken())).toBeNull();
    for (const bad of ["", "x", `${linkToken}x`, newOperateAsToken()]) {
      expect(await system.operateAs.redeem(bad, newOperateAsToken()), bad).toBeNull();
    }
  });

  it("doesn't open a link for someone who left the workspace since", async () => {
    const leaver = randomUUID();
    await admin.query("insert into users (id, email) values ($1, 'leaver@example.com')", [leaver]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [A, leaver],
    );
    const { linkToken } = await start({ userId: leaver });
    await admin.query("delete from memberships where workspace_id = $1 and user_id = $2", [
      A,
      leaver,
    ]);
    expect(await system.operateAs.redeem(linkToken, newOperateAsToken())).toBeNull();
  });

  it("dies at its expiry, and nothing renews it", async () => {
    const { started, cookie } = await opened({ ttlMinutes: 1 });
    // Checking it again and again changes nothing about when it ends.
    for (let i = 0; i < 3; i++) expect(await system.operateAs.active(cookie)).not.toBeNull();
    const { rows } = await admin.query<{ expires_at: Date }>(
      "select expires_at from operate_as_sessions where id = $1",
      [started.sessionId],
    );
    expect(rows[0]?.expires_at).toEqual(started.expiresAt);
    await admin.query(
      `update operate_as_sessions set started_at = started_at - interval '2 minutes',
         link_expires_at = link_expires_at - interval '2 minutes',
         redeemed_at = redeemed_at - interval '2 minutes',
         expires_at = expires_at - interval '2 minutes' where id = $1`,
      [started.sessionId],
    );
    expect(await system.operateAs.active(cookie)).toBeNull();
  });

  it("ends once, by token or by id, and only for the plugin that started it", async () => {
    const one = await opened();
    expect(await system.operateAs.endByToken(one.cookie, "ended")).toMatchObject({
      sessionId: one.started.sessionId,
    });
    expect(await system.operateAs.active(one.cookie)).toBeNull();
    expect(await system.operateAs.endByToken(one.cookie, "ended")).toBeNull();

    const two = await opened();
    expect(await system.operateAs.end(two.started.sessionId, "ended", "another-plugin")).toBeNull();
    expect(await system.operateAs.active(two.cookie)).not.toBeNull();
    const ended = await system.operateAs.end(two.started.sessionId, "ended", PLUGIN);
    expect(ended?.endedAt).toBeInstanceOf(Date);
    expect(await system.operateAs.active(two.cookie)).toBeNull();
    expect(await system.operateAs.end(two.started.sessionId, "ended", PLUGIN)).toBeNull();

    // An unopened link can be ended too, and then never opens.
    const three = await start();
    expect(await system.operateAs.end(three.sessionId, "ended", PLUGIN)).not.toBeNull();
    expect(await system.operateAs.redeem(three.linkToken, newOperateAsToken())).toBeNull();
  });

  it("records a session ended after its expiry, but before the sweep, as expired then", async () => {
    const one = await opened({ ttlMinutes: 5 });
    const two = await opened({ ttlMinutes: 5 });
    await admin.query(
      `update operate_as_sessions set started_at = started_at - interval '10 minutes',
         link_expires_at = link_expires_at - interval '10 minutes',
         redeemed_at = redeemed_at - interval '10 minutes',
         expires_at = expires_at - interval '10 minutes' where id = any($1)`,
      [[one.started.sessionId, two.started.sessionId]],
    );
    await system.operateAs.endByToken(one.cookie, "ended");
    await system.operateAs.end(two.started.sessionId, "ended", PLUGIN);
    const { rows } = await admin.query<{ end_reason: string; ended_at: Date; expires_at: Date }>(
      "select end_reason, ended_at, expires_at from operate_as_sessions where id = any($1)",
      [[one.started.sessionId, two.started.sessionId]],
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.end_reason).toBe("expired");
      expect(row.ended_at).toEqual(row.expires_at);
    }
  });

  it("tells of each end at most once, a refused start's too", async () => {
    const { started } = await opened();
    expect(await system.operateAs.claimEndNotice(started.sessionId)).toBeNull();
    await system.operateAs.end(started.sessionId, "ended");
    expect(await system.operateAs.claimEndNotice(started.sessionId)).toMatchObject({
      sessionId: started.sessionId,
    });
    expect(await system.operateAs.claimEndNotice(started.sessionId)).toBeNull();

    const refused = await start();
    await system.operateAs.end(refused.sessionId, "hook_failed");
    // The host may have accepted the start after timing out, so it hears of the end too.
    expect(await system.operateAs.claimEndNotice(refused.sessionId)).toMatchObject({
      sessionId: refused.sessionId,
    });
    expect(await system.operateAs.claimEndNotice(refused.sessionId)).toBeNull();
  });

  it("sweeps unused links and expired sessions, ending them at the time they ended", async () => {
    // Earlier tests leave ended sessions not yet told: clear them first.
    while ((await system.operateAs.sweep(100)).length > 0);
    const unused = await start();
    const expired = await opened({ ttlMinutes: 5 });
    const running = await opened();
    await admin.query(
      `update operate_as_sessions set started_at = started_at - interval '10 minutes',
         link_expires_at = link_expires_at - interval '10 minutes',
         redeemed_at = redeemed_at - interval '10 minutes',
         expires_at = expires_at - interval '10 minutes' where id = any($1)`,
      [[unused.sessionId, expired.started.sessionId]],
    );
    const swept = await system.operateAs.sweep(100);
    expect(swept.map((r) => r.sessionId).sort()).toEqual(
      [unused.sessionId, expired.started.sessionId].sort(),
    );
    const { rows } = await admin.query<{
      id: string;
      end_reason: string;
      ended_at: Date;
      link_expires_at: Date;
      expires_at: Date;
    }>(
      "select id, end_reason, ended_at, link_expires_at, expires_at from operate_as_sessions where id = any($1)",
      [[unused.sessionId, expired.started.sessionId]],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(unused.sessionId)).toMatchObject({ end_reason: "link_unused" });
    expect(byId.get(unused.sessionId)?.ended_at).toEqual(
      byId.get(unused.sessionId)?.link_expires_at,
    );
    expect(byId.get(expired.started.sessionId)).toMatchObject({ end_reason: "expired" });
    expect(await system.operateAs.sweep(100)).toEqual([]);
    expect(await system.operateAs.active(running.cookie)).not.toBeNull();
  });

  it("never touches the member's own sessions", async () => {
    const token = `own-${randomUUID()}`;
    await admin.query(
      `insert into sessions (id, user_id, token, expires_at)
       values ($1, $2, $3, now() + interval '14 days')`,
      [randomUUID(), member, token],
    );
    const before = await admin.query("select * from sessions where user_id = $1", [member]);
    const { started, cookie } = await opened();
    await system.operateAs.active(cookie);
    await system.operateAs.endByToken(cookie, "ended");
    await system.operateAs.claimEndNotice(started.sessionId);
    await system.operateAs.sweep(100);
    const after = await admin.query("select * from sessions where user_id = $1", [member]);
    expect(after.rows).toEqual(before.rows);
    const { rows: accounts } = await admin.query(
      "select count(*)::int as n from accounts where user_id = $1",
      [member],
    );
    expect(accounts).toEqual([{ n: 0 }]);
  });

  it("keeps each workspace's sessions to itself", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      startOperateAs(tx, PLUGIN, request({ workspaceId: B, userId: outsider })),
    );
    const inA = await conn.tenant.withWorkspace(A, (tx) => listOperateAsSessions(tx));
    const inB = await conn.tenant.withWorkspace(B, (tx) => listOperateAsSessions(tx));
    expect(inA.length).toBeGreaterThan(0);
    expect(inA.every((s) => s.workspaceId === A)).toBe(true);
    expect(inB.map((s) => s.workspaceId)).toEqual([B]);
    // Starting in A for B's workspace, or for B's member, is refused.
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        startOperateAs(tx, PLUGIN, request({ workspaceId: B, userId: outsider })),
      ),
    ).rejects.toThrow(OperateAsRefusedError);
    await expect(start({ userId: outsider })).rejects.toThrow(OperateAsRefusedError);
    // The app can't write a row for another workspace, nor change or delete one.
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(
          `insert into operate_as_sessions (workspace_id, user_id, started_by, staff_name,
             staff_email, reason, link_token_hash, link_expires_at, expires_at)
           values ('${B}', '${outsider}', 'x', 'x', 'x@y.z', 'x', '${"a".repeat(64)}',
             now() + interval '1 minute', now() + interval '5 minutes')` as never,
        ),
      ),
    ).rejects.toMatchObject(refusedBy(/row-level security/));
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.execute("update operate_as_sessions set write = true" as never),
      ),
    ).rejects.toMatchObject(refusedBy(/permission denied/));
    await expect(
      conn.tenant.withWorkspace(A, (tx) => tx.execute("delete from operate_as_sessions" as never)),
    ).rejects.toMatchObject(refusedBy(/permission denied/));
  });

  it("lets the system role change only what opening and ending a session sets", async () => {
    const sys = new pg.Client({ connectionString: db.systemUrl });
    await sys.connect();
    try {
      for (const set of [
        "write = true",
        "expires_at = expires_at + interval '1 minute'",
        "user_id = user_id",
        "staff_name = 'x'",
        "reason = 'x'",
        "workspace_id = workspace_id",
      ]) {
        await expect(sys.query(`update operate_as_sessions set ${set}`), set).rejects.toThrow(
          /permission denied/,
        );
      }
      await expect(sys.query("delete from operate_as_sessions")).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await sys.end();
    }
  });
});
