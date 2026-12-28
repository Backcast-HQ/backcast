// Sessions held to one workspace on one host (ADR 0063): what a cookie's token opens, where, and
// everything that ends it. Against Postgres, as the roles the app uses.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connect,
  hashToken,
  listAuditEvents,
  loadMigrations,
  newToken,
  removeMember,
  startWorkspaceSession,
  systemDatabase,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const HOST = "reports.agency.example";

describe.runIf(adminUrl)("sessions held to one workspace", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let pool: pg.Pool;
  let conn: Connection;
  let system: SystemDatabase;
  const [A, B] = [randomUUID(), randomUUID()];
  const [ada, bo] = [randomUUID(), randomUUID()];

  /** A Better Auth sign-in, as it would save one. */
  async function signIn(user = ada, lasts = "7 days"): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, $2, now() + $3::interval) returning id`,
      [user, randomUUID(), lasts],
    );
    return rows[0]?.id ?? "";
  }
  const start = (signInId: string, over = {}) =>
    drizzle(pool).transaction((tx) =>
      startWorkspaceSession(tx, { userId: ada, workspaceId: A, host: HOST, signInId, ...over }),
    );
  const at = { host: HOST, workspaceId: A };
  const rows = async () => (await admin.query("select 1 from workspace_sessions")).rowCount;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_ws_sessions");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    pool = new pg.Pool({ connectionString: db.systemUrl, max: 3 });
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'ws-a'), ($2, 'B', 'ws-b')",
      [A, B],
    );
    await admin.query(
      `insert into users (id, email, name)
       values ($1, 'ada@example.com', 'Ada'), ($2, 'bo@example.com', '')`,
      [ada, bo],
    );
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    await admin.query("delete from sessions");
    await admin.query("delete from memberships");
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'member'), ($2, $3, 'owner'), ($2, $4, 'owner') on conflict do nothing`,
      [A, B, ada, bo],
    );
  });

  it("opens its workspace on its host, for its person", async () => {
    const token = await start(await signIn());
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await system.workspaceSessions.active(token ?? "", at)).toEqual({
      sessionId: expect.any(String),
      workspaceId: A,
      workspaceSlug: "ws-a",
      user: { id: ada, email: "ada@example.com", name: "Ada" },
      providerId: null,
    });
    // The token itself is nowhere in the table.
    const { rows: saved } = await admin.query("select * from workspace_sessions");
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(saved[0]).toMatchObject({ token_hash: hashToken(token ?? "") });
  });

  it("opens nothing on another host, or for another workspace, even one of theirs", async () => {
    const token = (await start(await signIn())) ?? "";
    for (const elsewhere of [
      { ...at, host: "app.example.com" },
      { ...at, host: "reports.other.example" },
      { ...at, workspaceId: B },
    ]) {
      expect(await system.workspaceSessions.active(token, elsewhere)).toBeNull();
    }
    for (const junk of ["", "x", newToken(), hashToken(token), `${token} `]) {
      expect(await system.workspaceSessions.active(junk, at)).toBeNull();
    }
  });

  it("starts only from a live sign-in of a member's own", async () => {
    const mine = await signIn();
    expect(await start(mine, { userId: bo })).toBeNull();
    expect(await start(await signIn(bo), { userId: bo })).toBeNull();
    expect(await start(await signIn(ada, "-1 second"))).toBeNull();
    expect(await start(randomUUID())).toBeNull();
    expect(await rows()).toBe(0);
  });

  it("ends with the sign-in it came from, whichever ends first", async () => {
    const signInId = await signIn();
    const other = await signIn();
    const [one, two, apart] = await Promise.all([start(signInId), start(signInId), start(other)]);
    // Signed out on the custom domain: the sign-in goes, and every session from it.
    expect(await system.workspaceSessions.end(one ?? "")).toEqual({ userId: ada });
    expect((await admin.query("select id from sessions")).rows).toEqual([{ id: other }]);
    expect(await system.workspaceSessions.active(one ?? "", at)).toBeNull();
    expect(await system.workspaceSessions.active(two ?? "", at)).toBeNull();
    expect(await system.workspaceSessions.active(apart ?? "", at)).not.toBeNull();
    expect(await system.workspaceSessions.end(one ?? "")).toBeNull();
    // Signed out on the shared host: Better Auth deletes its row.
    await admin.query("delete from sessions where id = $1", [other]);
    expect(await rows()).toBe(0);
  });

  it("stops when the sign-in expires, or two weeks after it started", async () => {
    const signInId = await signIn();
    const token = (await start(signInId)) ?? "";
    await admin.query("update sessions set expires_at = now() where id = $1", [signInId]);
    expect(await system.workspaceSessions.active(token, at)).toBeNull();
    await admin.query("update sessions set expires_at = now() + interval '90 days'");
    expect(await system.workspaceSessions.active(token, at)).not.toBeNull();
    await admin.query(
      `update workspace_sessions
       set created_at = now() - interval '14 days', expires_at = now() - interval '1 second'`,
    );
    expect(await system.workspaceSessions.active(token, at)).toBeNull();
    // The next one started clears it away.
    expect(await start(signInId)).not.toBeNull();
    expect(await rows()).toBe(1);
    // Never longer, and never extended by the app.
    await expect(
      admin.query("update workspace_sessions set expires_at = created_at + interval '15 days'"),
    ).rejects.toThrow(/workspace_sessions_ttl/);
    await expect(
      pool.query("update workspace_sessions set expires_at = now()"),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("ends when the person is removed from the workspace, as the app removes them", async () => {
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
      [A, bo],
    );
    const token = (await start(await signIn())) ?? "";
    await conn.tenant.withWorkspace(A, (tx) => removeMember(tx, ada));
    expect(await system.workspaceSessions.active(token, at)).toBeNull();
    expect(await rows()).toBe(0);
    // Their own sign-in is theirs still.
    expect((await admin.query("select 1 from sessions")).rowCount).toBe(1);
  });

  it("never deadlocks with the person being removed, and never outlives it", async () => {
    // An expired session of theirs, which starting another sweeps and removing them deletes.
    const signInId = await signIn();
    await start(signInId);
    await admin.query(
      `update workspace_sessions
       set created_at = now() - interval '14 days', expires_at = now() - interval '1 second'`,
    );
    const removing = new pg.Client({ connectionString: db.url });
    await removing.connect();
    try {
      await removing.query("begin");
      // removeMember's locks, stopped just before it deletes the row.
      await removing.query("select 1 from workspaces where id = $1 for key share", [A]);
      await removing.query(
        "select 1 from memberships where workspace_id = $1 and user_id = $2 for update",
        [A, ada],
      );
      const starting = start(signInId);
      // It waits for the membership.
      await expect
        .poll(async () => {
          const { rows: waiting } = await admin.query(
            `select 1 from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return waiting.length;
        })
        .toBe(1);
      // Deleting the member cascades to that expired session. Had starting swept it before it
      // waited, each would hold what the other wants.
      await removing.query("delete from memberships where workspace_id = $1 and user_id = $2", [
        A,
        ada,
      ]);
      await removing.query("commit");
      expect(await starting).toBeNull();
      expect(await rows()).toBe(0);
    } finally {
      await removing.end();
    }
  });

  describe("handed over from the shared host", () => {
    const state = newToken();
    const client = { ip: "203.0.113.9", userAgent: "Mozilla/5.0 (test)" };
    const store = () => system.workspaceSessions;
    const handOff = async (over = {}, signInId?: string) =>
      store().handOff(
        {
          userId: ada,
          workspaceId: A,
          host: HOST,
          signInId: signInId ?? (await signIn()),
          ...over,
        },
        hashToken(state),
        "/b/1?x=1",
      );
    const redeem = (token: string | null, over = {}, held = state, log = false) =>
      store().redeem(
        token ?? "",
        held,
        { ...at, logged: "auth.handed_off", ...over },
        { client, log: async () => log },
      );
    const unspent = async () => (await admin.query("select 1 from session_handoffs")).rowCount;

    it("starts one session, in the browser that asked, and says where to go", async () => {
      const token = await handOff();
      const done = await redeem(token);
      expect(done).toEqual({ token: expect.any(String), returnPath: "/b/1?x=1", userId: ada });
      // The cookie's token isn't the one that was in the address.
      expect(done?.token).not.toBe(token);
      expect(await store().active(done?.token ?? "", at)).toMatchObject({ user: { id: ada } });
      expect(await store().active(token ?? "", at)).toBeNull();
      // Once.
      expect(await redeem(token)).toBeNull();
      expect(await rows()).toBe(1);
    });

    it("keeps only hashes", async () => {
      const token = (await handOff()) ?? "";
      const { rows: saved } = await admin.query("select * from session_handoffs");
      expect(JSON.stringify(saved)).not.toContain(token);
      expect(JSON.stringify(saved)).not.toContain(state);
    });

    it("lets one of two at once through", async () => {
      const token = await handOff();
      const both = await Promise.all([redeem(token), redeem(token)]);
      expect(both.filter(Boolean)).toHaveLength(1);
    });

    it("is spent by a wrong try: another browser's state, host or workspace", async () => {
      for (const wrong of [
        (t: string | null) => redeem(t, {}, newToken()),
        (t: string | null) => redeem(t, {}, ""),
        (t: string | null) => redeem(t, {}, hashToken(state)),
        (t: string | null) => redeem(t, { host: "reports.other.example" }),
        (t: string | null) => redeem(t, { workspaceId: B }),
      ]) {
        const token = await handOff();
        expect(await wrong(token)).toBeNull();
        expect(await redeem(token)).toBeNull();
      }
      expect(await rows()).toBe(0);
      expect(await unspent()).toBe(0);
      expect(await redeem(newToken())).toBeNull();
      expect(await redeem("x")).toBeNull();
    });

    it("lasts two minutes, and no longer than the sign-in or the membership", async () => {
      const late = await handOff();
      await admin.query(
        `update session_handoffs set created_at = created_at - interval '2 minutes',
           expires_at = expires_at - interval '2 minutes'`,
      );
      expect(await redeem(late)).toBeNull();

      const signInId = await signIn();
      const signedOut = await handOff({}, signInId);
      await admin.query("delete from sessions where id = $1", [signInId]);
      expect(await redeem(signedOut)).toBeNull();

      const expiring = await signIn();
      const expired = await handOff({}, expiring);
      await admin.query("update sessions set expires_at = now() where id = $1", [expiring]);
      expect(await redeem(expired)).toBeNull();

      const removed = await handOff();
      await admin.query("delete from memberships where workspace_id = $1 and user_id = $2", [
        A,
        ada,
      ]);
      expect(await redeem(removed)).toBeNull();
      expect(await rows()).toBe(0);
    });

    it("isn't made for someone who isn't a member, or from someone else's sign-in", async () => {
      expect(await handOff({ userId: bo }, await signIn(bo))).toBeNull();
      expect(await handOff({ userId: ada }, await signIn(bo))).toBeNull();
      expect(await handOff({}, randomUUID())).toBeNull();
      expect(await unspent()).toBe(0);
    });

    it("clears away the person's own that ran out", async () => {
      await handOff();
      await admin.query(
        `update session_handoffs set created_at = created_at - interval '3 minutes',
           expires_at = expires_at - interval '3 minutes'`,
      );
      await handOff();
      expect(await unspent()).toBe(1);
    });

    it("holds a path and nothing else to go to, whoever writes it", async () => {
      const signInId = await signIn();
      const make = (path: string) =>
        store().handOff(
          { userId: ada, workspaceId: A, host: HOST, signInId },
          hashToken(state),
          path,
        );
      for (const path of ["//evil.example", "/\\evil.example", "https://evil.example", "", "x"]) {
        await expect(make(path), path).rejects.toThrow();
      }
      for (const path of ["/", "/b/1", "/?x=//y"]) expect(await make(path), path).not.toBeNull();
    });

    it("goes in that workspace's audit log alone, and only when it keeps one", async () => {
      const events = async (id: string) =>
        (await conn.tenant.withWorkspace(id, (tx) => listAuditEvents(tx))).events;
      await redeem(await handOff());
      expect(await events(A)).toEqual([]);
      const token = await handOff();
      const done = await redeem(token, {}, state, true);
      expect(await redeem(await handOff(), {}, newToken(), true)).toBeNull();
      const [event, ...more] = await events(A);
      expect(more).toEqual([]);
      expect(event).toMatchObject({
        action: "auth.handed_off",
        actor: { kind: "user", userId: ada, name: "Ada", email: "ada@example.com" },
        summary: "Signed in on the workspace's own domain.",
        ...client,
      });
      for (const secret of [token, done?.token, state]) {
        expect(JSON.stringify(event)).not.toContain(secret);
      }
      expect(await events(B)).toEqual([]);
    });
  });

  it("is out of the app role's reach, whatever workspace it sets", async () => {
    await start(await signIn());
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await app.query("select set_config('app.workspace_id', $1, false)", [A]);
      for (const table of ["workspace_sessions", "session_handoffs"]) {
        await expect(app.query(`select 1 from ${table}`)).rejects.toMatchObject({ code: "42501" });
      }
    } finally {
      await app.end();
    }
  });

  it("goes with its workspace, and its migrations go up and down", async () => {
    const [C] = [randomUUID()];
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'C', 'ws-c')", [C]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
      [C, ada],
    );
    await start(await signIn(), { workspaceId: C });
    await admin.query("delete from workspaces where id = $1", [C]);
    expect(await rows()).toBe(0);

    // 0128 builds on both, so it goes first and comes back last.
    const later = loadMigrations().find((m) => m.id === "0128_sso_sign_in");
    for (const [id, table] of [
      ["0125_workspace_sessions", "workspace_sessions"],
      ["0126_session_handoffs", "session_handoffs"],
    ]) {
      const migration = loadMigrations().find((m) => m.id === id);
      if (!migration) throw new Error(`${id} is missing`);
      const name = async () =>
        (await admin.query("select to_regclass($1)::text as name", [`public.${table}`])).rows;
      await admin.query("begin");
      await admin.query(later?.down ?? "");
      if (table === "workspace_sessions") await admin.query("drop table session_handoffs");
      await admin.query(migration.down);
      expect(await name()).toEqual([{ name: null }]);
      await admin.query(migration.up);
      expect(await name()).toEqual([{ name: table }]);
      await admin.query("rollback");
    }
  });
});
