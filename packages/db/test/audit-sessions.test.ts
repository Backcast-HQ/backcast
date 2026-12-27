// Sign-ins and sessions as a member in the audit log (ADR 0061): whose logs a sign-in goes in, what
// a guesser can and can't put there, and a session's start, opening and end under one actor.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditGate,
  beginOperateAs,
  connect,
  FAILED_SIGN_INS_AN_HOUR,
  listAuditEvents,
  newOperateAsToken,
  OperateAsHookError,
  recordSignIn,
  startOperateAs,
  systemDatabase,
  updateBrand,
  type AuditClient,
  type Connection,
  type SignInAction,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const CLIENT: AuditClient = { ip: "203.0.113.9", userAgent: "Mozilla/5.0 (test)" };

describe.runIf(adminUrl)("sessions in the audit log", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  const A = randomUUID();
  const B = randomUUID();
  const OFF = randomUUID();
  const OTHER = randomUUID();
  const ada = randomUUID();
  const onError = vi.fn();
  const gate = (ask = async (w: { id: string }) => w.id !== OFF) =>
    auditGate({ ask, onError, tenant: () => conn.tenant });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_audit_sessions");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl, { max: 5 });
    await admin.query(
      `insert into workspaces (id, name, slug)
       values ($1, 'A', 'as-a'), ($2, 'B', 'as-b'), ($3, 'Off', 'as-off'), ($4, 'Other', 'as-other')`,
      [A, B, OFF, OTHER],
    );
    await admin.query("insert into users (id, email, name) values ($1, 'ada@example.com', 'Ada')", [
      ada,
    ]);
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $4, 'owner'), ($2, $4, 'member'), ($3, $4, 'member')`,
      [A, B, OFF, ada],
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    onError.mockReset();
    await admin.query("delete from audit_events");
  });

  const events = async (id = A) =>
    (await conn.tenant.withWorkspace(id, (tx) => listAuditEvents(tx))).events.reverse();
  const record = (action: SignInAction, client = CLIENT, g = gate(), who = ada) =>
    recordSignIn({ tenant: conn.tenant, gate: g, onError }, action, who, client);

  describe("signing in", () => {
    it("goes in the log of each of the person's workspaces that keeps one, and no other", async () => {
      await record("auth.signed_in");
      await record("auth.signed_out");
      const actor = { kind: "user", userId: ada, name: "Ada", email: "ada@example.com" };
      for (const id of [A, B]) {
        expect(await events(id)).toMatchObject([
          { action: "auth.signed_in", actor, target: null, summary: "Signed in.", ...CLIENT },
          { action: "auth.signed_out", actor, target: null, summary: "Signed out.", ...CLIENT },
        ]);
      }
      expect(await events(OFF)).toEqual([]);
      expect(await events(OTHER)).toEqual([]);
    });

    it("writes nothing for someone in no workspace, and reads nothing with no host", async () => {
      await record("auth.signed_in", CLIENT, gate(), randomUUID());
      const tenant = { withUser: vi.fn(), withWorkspace: vi.fn() };
      const none = auditGate({ onError, tenant: () => conn.tenant });
      await recordSignIn(
        { tenant: tenant as never, gate: none, onError },
        "auth.signed_in",
        ada,
        CLIENT,
      );
      expect(tenant.withUser).not.toHaveBeenCalled();
      expect((await admin.query("select 1 from audit_events")).rows).toEqual([]);
      expect(onError).not.toHaveBeenCalled();
    });

    it("keeps a browser's words as data, and only a real address", async () => {
      await record("auth.signed_in", {
        ip: "not an address; drop table",
        userAgent: `<script>\u0000\u001b[31m${"x".repeat(600)}`,
      });
      const [event] = await events();
      expect(event?.ip).toBeNull();
      expect(event?.userAgent).toBe(`<script>[31m${"x".repeat(500)}`);
      expect(event?.summary).toBe("Signed in.");
      await record("auth.signed_in", { ip: "2001:db8::1", userAgent: " \t" });
      expect((await events())[1]).toMatchObject({ ip: "2001:db8::1", userAgent: null });
    });

    it("never rejects, and one workspace's failure doesn't cost another its event", async () => {
      await admin.query(
        `alter table audit_events add constraint broken check (workspace_id <> '${A}')`,
      );
      try {
        await record("auth.signed_in");
      } finally {
        await admin.query("alter table audit_events drop constraint broken");
      }
      expect(onError).toHaveBeenCalledTimes(1);
      expect(await events(A)).toEqual([]);
      expect(await events(B)).toHaveLength(1);
    });
  });

  describe("a failed sign-in", () => {
    it("names the member it was aimed at, and nobody as the one who tried", async () => {
      await record("auth.sign_in_failed");
      expect(await events()).toMatchObject([
        {
          action: "auth.sign_in_failed",
          actor: { kind: "user", userId: null, name: null, email: null },
          target: { type: "member", id: ada, label: "Ada" },
          summary: "A sign-in to a member's account failed.",
          ...CLIENT,
        },
      ]);
    });

    it("can't fill a log, however many try at once", async () => {
      const g = gate();
      await Promise.all(
        Array.from({ length: FAILED_SIGN_INS_AN_HOUR * 2 }, (_, i) =>
          record("auth.sign_in_failed", { ...CLIENT, ip: `203.0.113.${i}` }, g),
        ),
      );
      const kept = await events();
      expect(kept).toHaveLength(FAILED_SIGN_INS_AN_HOUR);
      expect(kept.filter((e) => /aren't listed/.test(e.summary))).toHaveLength(1);
      expect(kept.at(-1)?.summary).toMatch(/Later failures this hour aren't listed/);
      // What the person does themselves is still logged, and an hour on, so are failures.
      await record("auth.signed_in");
      expect((await events()).at(-1)?.action).toBe("auth.signed_in");
      await admin.query("update audit_events set at = at - interval '61 minutes'");
      await record("auth.sign_in_failed");
      expect((await events()).at(-1)?.summary).toBe("A sign-in to a member's account failed.");
    }, 30_000);

    it("finds an account by address only for the system role's caller", async () => {
      expect(await system.userIdByEmail(" ADA@example.com ")).toBe(ada);
      expect(await system.userIdByEmail("nobody@example.com")).toBeNull();
    });
  });

  describe("a session as a member", () => {
    const staff = { name: "Sam", email: "sam@host.example" };
    const actor = {
      kind: "staff",
      staffEmail: staff.email,
      userId: ada,
      name: "Ada",
      email: "ada@example.com",
    };
    const env = { BACKCAST_BASE_URL: "https://backcast.example.com" };
    const begin = (
      over: { workspaceId?: string; write?: boolean; tell?: () => Promise<void> } = {},
    ) => {
      const { workspaceId = A, write = false, tell } = over;
      return beginOperateAs(
        {
          tenant: conn.tenant,
          start: startOperateAs,
          end: (id) => system.operateAs.end(id, "hook_failed"),
          audit: (id) => gate().system(id),
          env,
          ...(tell ? { tell } : {}),
        },
        "@example/host",
        { workspaceId, userId: ada, staff, reason: "Ticket 1: a private detail", write },
      );
    };
    const tokenOf = (url: string) => /operate-as\/([^/]+)/.exec(url)?.[1] ?? "";

    it("logs its start, its opening with where from, and its end, all as the staff's", async () => {
      const { sessionId, url } = await begin();
      const cookie = newOperateAsToken();
      expect(await system.operateAs.redeem(tokenOf(url), cookie, undefined, CLIENT)).not.toBeNull();
      // Spent: opening it again is no event.
      expect(await system.operateAs.redeem(tokenOf(url), newOperateAsToken())).toBeNull();
      expect(await system.operateAs.endByToken(cookie, "ended")).not.toBeNull();
      expect(await system.operateAs.end(sessionId, "ended")).toBeNull();
      const target = { type: "operate_as_session", id: sessionId, label: "Sam" };
      const nowhere = { ip: null, userAgent: null };
      const log = await events();
      expect(log).toMatchObject([
        { action: "operate_as.started", actor, target, ...nowhere },
        { action: "operate_as.opened", actor, target, ...CLIENT },
        { action: "operate_as.ended", actor, target, ...nowhere },
      ]);
      expect(log.map((e) => e.summary)).toEqual([
        "Started a session as a member, to look only.",
        "Opened a session as a member.",
        "A session as a member ended.",
      ]);
      expect(JSON.stringify(log)).not.toContain("private detail");
    });

    it("says how each one ended", async () => {
      await expect(
        begin({ write: true, tell: () => Promise.reject(new Error("down")) }),
      ).rejects.toThrow(OperateAsHookError);
      const unused = await begin();
      const ranOut = await begin();
      const cookie = newOperateAsToken();
      await system.operateAs.redeem(tokenOf(ranOut.url), cookie);
      await admin.query(
        `update operate_as_sessions
         set started_at = started_at - interval '40 minutes',
           link_expires_at = link_expires_at - interval '40 minutes',
           expires_at = expires_at - interval '40 minutes'
         where id = any($1)`,
        [[unused.sessionId, ranOut.sessionId]],
      );
      await system.operateAs.sweep(100);
      await system.operateAs.sweep(100);
      const ends = (await events()).filter((e) => e.action === "operate_as.ended");
      expect(ends.map((e) => [e.target?.id, e.summary]).slice(1)).toEqual([
        [unused.sessionId, "A session as a member ended, because its link wasn't opened."],
        [ranOut.sessionId, "A session as a member ran out of time."],
      ]);
      expect(ends[0]?.summary).toBe("A session as a member was stopped before it could be opened.");
      for (const e of ends) expect(e.actor).toEqual(actor);
    });

    it("logs none of it where the log is off, and nothing for one refused", async () => {
      const { sessionId, url } = await begin({ workspaceId: OFF });
      await system.operateAs.redeem(tokenOf(url), newOperateAsToken(), undefined, CLIENT);
      await system.operateAs.end(sessionId, "ended");
      expect(await events(OFF)).toEqual([]);
      await expect(begin({ workspaceId: OTHER })).rejects.toThrow("isn't a member");
      expect((await admin.query("select 1 from audit_events")).rows).toEqual([]);
    });

    it("leaves the actor alone where no session started", async () => {
      const brand = randomUUID();
      await admin.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'Harbor', 'UTC', 'USD')`,
        [A, brand],
      );
      const me = { kind: "user" as const, userId: ada, name: "Ada", email: "ada@example.com" };
      await conn.tenant.withWorkspace(A, (tx) => updateBrand(tx, brand, { name: "Tea" }), {
        audit: { workspaceId: A, actor: me },
      });
      expect((await events())[0]?.actor).toEqual(me);
    });
  });
});
