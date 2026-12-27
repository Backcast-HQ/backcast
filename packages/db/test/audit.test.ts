// The audit log itself (ADR 0061, migration 0119): written with a change or not at all, kept to its
// workspace, append-only for the app, read a page at a time, pruned and forgotten as it should be.
// What each change writes is in audit-changes.test.ts.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AUDIT_ACTIONS,
  auditServices,
  connect,
  listAuditEvents,
  recordAudit,
  systemDatabase,
  type AuditActor,
  type AuditContext,
  type AuditEvent,
  type AuditFilter,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe("AUDIT_ACTIONS", () => {
  it("are thing.verb, with no repeats, and can't be changed", () => {
    for (const action of AUDIT_ACTIONS) expect(action).toMatch(/^[a-z]+(_[a-z]+)*\.[a-z_]+$/);
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
    expect(Object.isFrozen(AUDIT_ACTIONS)).toBe(true);
    // The names the host's page was built against, and the ones kept for what comes next.
    for (const name of [
      "member.invited",
      "member.scope_changed",
      "connection.removed",
      "report.published",
      "auth.sign_in_failed",
      "brand.archived",
    ]) {
      expect(AUDIT_ACTIONS).toContain(name);
    }
  });
});

describe.runIf(adminUrl)("the audit log", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let app: Connection;
  let system: SystemDatabase;
  const A = randomUUID();
  const B = randomUUID();
  const ada = randomUUID();
  const bo = randomUUID();

  const person = (userId = ada): AuditActor => ({
    kind: "user",
    userId,
    name: "Ada",
    email: "ada@example.com",
  });
  const by = (actor: AuditActor, workspaceId = A): { audit: AuditContext } => ({
    audit: { workspaceId, actor },
  });
  const list = (filter: AuditFilter = {}, workspaceId = A) =>
    app.tenant.withWorkspace(workspaceId, (tx) => listAuditEvents(tx, filter));
  const log = (actor: AuditActor, label: string, workspaceId = A) =>
    app.tenant.withWorkspace(
      workspaceId,
      (tx) => recordAudit(tx, "report.deleted", { type: "report", id: randomUUID(), label }),
      by(actor, workspaceId),
    );
  const all = async () =>
    (await admin.query<Record<string, unknown>>("select * from audit_events order by at, id")).rows;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_audit", { jobs: true });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    app = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'a-w'), ($2, 'B', 'b-w')",
      [A, B],
    );
    await admin.query(
      `insert into users (id, email, name)
       values ($1, 'ada@example.com', 'Ada'), ($2, 'bo@example.com', 'Bo')`,
      [ada, bo],
    );
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    await admin.query("delete from audit_events");
  });

  it("writes an event with its actor, target and the core's own sentence", async () => {
    await log(person(), "Weekly, <b>2</b>");
    const { events, cursor } = await list();
    expect(cursor).toBeNull();
    expect(events).toEqual([
      {
        id: expect.any(String) as string,
        at: expect.any(Date) as Date,
        actor: person(),
        action: "report.deleted",
        target: { type: "report", id: expect.any(String) as string, label: "Weekly, <b>2</b>" },
        summary: "Deleted a report.",
        ip: null,
        userAgent: null,
      } satisfies AuditEvent,
    ]);
  });

  it("keeps each kind of actor as it was given", async () => {
    const actors: AuditActor[] = [
      person(),
      { kind: "user", userId: null, name: null, email: null },
      { kind: "staff", staffEmail: "sam@host.example", userId: ada, name: null, email: "a@b.co" },
      { kind: "api_key", keyId: "abcdefgh12345678", label: "Looker" },
      { kind: "system" },
    ];
    for (const actor of actors) await log(actor, "r");
    expect((await list()).events.map((e) => e.actor).reverse()).toEqual(actors);
  });

  it("writes nothing in a transaction opened without it", async () => {
    await app.tenant.withWorkspace(A, (tx) => recordAudit(tx, "brand.added", null));
    await app.tenant.withWorkspace(A, (tx) => recordAudit(tx, "brand.added", null), {
      audit: null,
    });
    expect(await all()).toEqual([]);
  });

  it("goes with the change when the transaction fails", async () => {
    await expect(
      app.tenant.withWorkspace(
        A,
        async (tx) => {
          await recordAudit(tx, "brand.added", null);
          expect((await listAuditEvents(tx)).events).toHaveLength(1);
          throw new Error("the change failed");
        },
        by(person()),
      ),
    ).rejects.toThrow("the change failed");
    expect(await all()).toEqual([]);
  });

  it("refuses another workspace's context before opening anything", async () => {
    let ran = false;
    await expect(
      app.tenant.withWorkspace(
        A,
        async () => {
          ran = true;
        },
        by(person(), B),
      ),
    ).rejects.toThrow("another workspace's");
    expect(ran).toBe(false);
  });

  it("cuts a long label or name rather than failing the change", async () => {
    await log({ ...person(), name: "n".repeat(500) } as AuditActor, `${"x".repeat(199)}😀`);
    const [event] = (await list()).events;
    expect(event?.target?.label).toBe("x".repeat(199));
    expect(event?.actor).toMatchObject({ name: "n".repeat(200) });
  });

  describe("who can reach it", () => {
    const asApp = async (workspace: string | null, statement: string, params: unknown[] = []) => {
      const c = new pg.Client({ connectionString: db.appUrl });
      await c.connect();
      try {
        await c.query("begin");
        if (workspace)
          await c.query("select set_config('app.workspace_id', $1, true)", [workspace]);
        return await c.query(statement, params);
      } finally {
        await c.end();
      }
    };

    it("shows a workspace only its own events, and nothing with none set", async () => {
      await log(person(), "a's");
      await log(person(bo), "b's", B);
      expect((await list({}, A)).events.map((e) => e.target?.label)).toEqual(["a's"]);
      expect((await list({}, B)).events.map((e) => e.target?.label)).toEqual(["b's"]);
      expect((await asApp(null, "select 1 from audit_events")).rows).toEqual([]);
      const { rows } = await admin.query<{ on: boolean; forced: boolean }>(
        `select relrowsecurity as on, relforcerowsecurity as forced from pg_class
         where relname = 'audit_events'`,
      );
      expect(rows).toEqual([{ on: true, forced: true }]);
    });

    it("refuses an event in another workspace", async () => {
      await expect(
        asApp(
          A,
          `insert into audit_events (workspace_id, actor_kind, action, summary)
           values ($1, 'system', 'brand.added', 'x')`,
          [B],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("lets the app add events, and never change, remove, date or number one", async () => {
      await log(person(), "kept");
      const denied = [
        "update audit_events set summary = 'x'",
        "update audit_events set actor_name = 'someone else'",
        "delete from audit_events",
        "truncate audit_events",
        `insert into audit_events (workspace_id, actor_kind, action, summary, at)
         values ('${A}', 'system', 'brand.added', 'x', '2020-01-01')`,
        `insert into audit_events (workspace_id, actor_kind, action, summary, id)
         values ('${A}', 'system', 'brand.added', 'x', gen_random_uuid())`,
      ];
      for (const statement of denied) {
        await expect(asApp(A, statement), statement).rejects.toMatchObject({ code: "42501" });
      }
      expect(await all()).toHaveLength(1);
    });

    it("lets backcast_system blank a person, and rewrite nothing", async () => {
      const c = new pg.Client({ connectionString: db.systemUrl });
      await c.connect();
      try {
        for (const column of ["summary", "action", "at", "actor_user_id", "staff_email"]) {
          await expect(
            c.query(`update audit_events set ${column} = ${column}`),
            column,
          ).rejects.toMatchObject({ code: "42501" });
        }
      } finally {
        await c.end();
      }
    });

    it("holds an address and a browser only on sign-ins and a session's opening", async () => {
      const put = (action: string) =>
        asApp(
          A,
          `insert into audit_events (workspace_id, actor_kind, action, summary, ip)
           values ($1, 'system', $2, 'x', '203.0.113.9')`,
          [A, action],
        );
      await expect(put("member.removed")).rejects.toMatchObject({ code: "23514" });
      await expect(put("operate_as.ended")).rejects.toMatchObject({ code: "23514" });
      await put("auth.signed_in");
      await put("operate_as.opened");
    });
  });

  describe("reading", () => {
    it("pages through events at the same instant without skipping or repeating one", async () => {
      // Microseconds apart and at the very same one: a cursor of milliseconds would lose some.
      const times = [
        "2026-12-20T10:00:00.123456Z",
        "2026-12-20T10:00:00.123456Z",
        "2026-12-20T10:00:00.123456Z",
        "2026-12-20T10:00:00.123457Z",
        "2026-12-20T10:00:00.123999Z",
        "2026-12-20T10:00:00.123001Z",
        "2026-12-20T09:59:59.999999Z",
      ];
      for (const at of times) {
        await admin.query(
          `insert into audit_events (workspace_id, actor_kind, action, summary, at)
           values ($1, 'system', 'brand.added', 'x', $2)`,
          [A, at],
        );
      }
      const want = (
        await admin.query<{ id: string }>("select id from audit_events order by at desc, id desc")
      ).rows.map((r) => r.id);
      for (const limit of [1, 2, 3, 6, 7]) {
        const got: string[] = [];
        let cursor: string | null | undefined;
        let pages = 0;
        do {
          const page = await list({ limit, ...(cursor ? { cursor } : {}) });
          got.push(...page.events.map((e) => e.id));
          cursor = page.cursor;
          pages += 1;
        } while (cursor);
        expect(got, `limit ${limit}`).toEqual(want);
        expect(pages, `limit ${limit}`).toBe(Math.ceil(want.length / limit));
      }
    });

    it("keeps its place when newer events arrive between pages", async () => {
      for (const label of ["1", "2", "3"]) await log(person(), label);
      const first = await list({ limit: 2 });
      await log(person(), "4");
      const second = await list({ limit: 2, cursor: first.cursor ?? "" });
      expect([...first.events, ...second.events].map((e) => e.target?.label)).toEqual([
        "3",
        "2",
        "1",
      ]);
    });

    it("filters by time, person and action", async () => {
      await app.tenant.withWorkspace(
        A,
        async (tx) => {
          await recordAudit(tx, "member.joined", null);
          await recordAudit(tx, "member.removed", null, "left");
          await recordAudit(tx, "brand.added", null);
        },
        by(person()),
      );
      await log({ kind: "system" }, "x");
      const actions = async (filter: AuditFilter) =>
        (await list(filter)).events.map((e) => e.action).sort();
      expect(await actions({ actorUserId: ada })).toEqual([
        "brand.added",
        "member.joined",
        "member.removed",
      ]);
      expect(await actions({ actorUserId: bo })).toEqual([]);
      expect(await actions({ actions: ["member.*"] })).toEqual(["member.joined", "member.removed"]);
      expect(await actions({ actions: ["member.joined", "report.*"] })).toEqual([
        "member.joined",
        "report.deleted",
      ]);
      expect(await actions({ actions: [] })).toEqual([]);
      const soon = new Date(Date.now() + 60_000);
      expect(await actions({ since: soon })).toEqual([]);
      expect(await actions({ before: soon, since: new Date(Date.now() - 60_000) })).toHaveLength(4);
      expect(await actions({ before: new Date(Date.now() - 60_000) })).toEqual([]);
    });

    it("refuses a filter it can't read", async () => {
      const bad: AuditFilter[] = [
        { limit: 0 },
        { limit: 1001 },
        { limit: 1.5 },
        { cursor: "nonsense" },
        { cursor: `2026-13-45T10:00:00.000000Z_${randomUUID()}` },
        { actions: ["member"] },
        { actions: ["%.*"] },
        { actorUserId: "ada" },
        { since: new Date("nonsense") },
      ];
      for (const filter of bad) {
        await expect(list(filter), JSON.stringify(filter)).rejects.toThrow(RangeError);
      }
    });
  });

  describe("for a plugin", () => {
    const services = () =>
      auditServices(
        () => app.tenant,
        () => system,
      );

    it("lists one workspace's log, and prunes only its events from before the time", async () => {
      await log(person(), "old");
      await log(person(), "old b", B);
      await admin.query("update audit_events set at = now() - interval '40 days'");
      await log(person(), "new");
      const cutoff = new Date(Date.now() - 30 * 86_400_000);
      expect(await services().prune(A, cutoff)).toBe(1);
      expect(await services().prune(A, cutoff)).toBe(0);
      const labels = async (id: string) =>
        (await services().list(id)).events.map((e) => e.target?.label);
      expect(await labels(A)).toEqual(["new"]);
      expect(await labels(B)).toEqual(["old b"]);
    });

    it("refuses what it can't read, and a prune without the system role", async () => {
      await expect(services().list("nope")).rejects.toThrow("UUID");
      await expect(services().prune("nope", new Date())).rejects.toThrow("UUID");
      await expect(services().prune(A, new Date("nonsense"))).rejects.toThrow("date");
      const without = auditServices(
        () => app.tenant,
        () => undefined,
      );
      await expect(without.prune(A, new Date())).rejects.toThrow("DATABASE_SYSTEM_URL");
    });
  });

  it("forgets a deleted account in every workspace, and keeps what happened", async () => {
    const cy = randomUUID();
    await admin.query("insert into users (id, email, name) values ($1, 'cy@example.com', 'Cy')", [
      cy,
    ]);
    const actor: AuditActor = { kind: "user", userId: cy, name: "Cy", email: "cy@example.com" };
    await log(actor, "Cy's report");
    for (const ws of [A, B]) {
      await app.tenant.withWorkspace(
        ws,
        async (tx) => {
          await recordAudit(
            tx,
            "member.removed",
            { type: "member", id: cy, label: "Cy" },
            "removed",
          );
          await recordAudit(
            tx,
            "member.invited",
            { type: "invitation", id: randomUUID(), label: "cy@example.com" },
            "member",
          );
        },
        by(person(), ws),
      );
    }
    await admin.query(
      `insert into audit_events
         (workspace_id, actor_kind, action, target_type, target_id, target_label, summary, ip, user_agent)
       values ($1, 'user', 'auth.sign_in_failed', 'member', $2, 'Cy', 'x', '203.0.113.9', 'agent')`,
      [A, cy],
    );
    // As the workspace purge deletes accounts: backcast_system, with no more than it's granted.
    const c = new pg.Client({ connectionString: db.systemUrl });
    await c.connect();
    await c.query("delete from users where id = $1", [cy]);
    await c.end();
    const rows = await all();
    expect(rows).toHaveLength(6);
    expect(JSON.stringify(rows)).not.toMatch(/cy@example\.com|"Cy"|203\.0\.113\.9|"agent"/i);
    const { events } = await list({ actorUserId: cy });
    expect(events).toMatchObject([
      {
        actor: { kind: "user", userId: cy, name: null, email: null },
        action: "report.deleted",
        // A report's name isn't the person.
        target: { label: "Cy's report" },
      },
    ]);
    // Nobody else's name went.
    expect(rows.filter((r) => r.actor_email === "ada@example.com")).toHaveLength(4);
  });

  it("goes with its workspace", async () => {
    const W = randomUUID();
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', 'w-w')", [W]);
    await log(person(), "x", W);
    await log(person(), "kept");
    await admin.query("delete from workspaces where id = $1", [W]);
    expect((await all()).map((r) => r.target_label)).toEqual(["kept"]);
  });
});
