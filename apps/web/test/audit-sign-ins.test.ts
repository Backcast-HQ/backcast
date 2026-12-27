// The sign-in form and Better Auth, for real, with a plugin that keeps audit logs (ADR 0061): a
// sign-in, a failed one and a sign-out reach the account's workspaces, a failure for an address
// with no account reaches nothing, and the answers don't differ.
import {
  auditServices,
  connect,
  systemDatabase,
  type AuditEvent,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { definePlugin, type BackcastPlugin } from "@backcast/plugin-api";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const PASSWORD = "correct horse battery staple";
const registered: BackcastPlugin[] = [];
const jar = new Map<string, string>();
let requestHeaders = new Headers();
let conn: Connection;
let system: SystemDatabase;
/** What after() was given: what runs once the response is sent. */
const afterwards: (() => Promise<void>)[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => afterwards.push(task) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => jar.set(name, value),
    delete: () => undefined,
  }),
  headers: async () => requestHeaders,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("../lib/db.ts", () => ({ getDb: () => conn, getSystemDb: () => system }));

describe.runIf(adminUrl)("signing in, with audit logs on", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  const ws = randomUUID();

  const auth = async () => (await import("../lib/auth.ts")).getAuth();
  const actions = () => import("../app/(auth)/actions.ts");
  const events = async (): Promise<AuditEvent[]> =>
    (
      await auditServices(
        () => conn.tenant,
        () => system,
      ).list(ws)
    ).events.reverse();
  const settle = async () => {
    const tasks = afterwards.splice(0);
    for (const task of tasks) await task();
    return tasks.length;
  };
  const credentials = (email: string, password = PASSWORD) => {
    const form = new FormData();
    form.set("email", email);
    form.set("password", password);
    return form;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_sign_ins");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    vi.stubEnv("DATABASE_SYSTEM_URL", db.systemUrl);
    vi.stubEnv("BACKCAST_AUTH_SECRET", "a-test-only-secret-at-least-32-characters");
    vi.stubEnv("BACKCAST_BASE_URL", "http://localhost:3000");
    vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "1");
    registered.push(
      definePlugin({
        name: "@example/audit",
        services: {
          auditLog: () => true,
          auth: { allowSignUp: async () => true },
        },
      }),
    );
    const { signUpWithPassword } = await import("../lib/auth.ts");
    await signUpWithPassword(
      { name: "Ada", email: "ada@example.com", password: PASSWORD },
      new Headers(),
    );
    afterwards.length = 0;
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', 'acme')", [ws]);
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       select $1, id, 'owner' from users`,
      [ws],
    );
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await conn?.close();
    await system?.close();
    await admin?.end();
    // The auth server's own pool has no way to close from here: the drop ends it.
    await db?.drop();
  });

  beforeEach(async () => {
    jar.clear();
    afterwards.length = 0;
    requestHeaders = new Headers({
      "user-agent": "Mozilla/5.0 (test)",
      "x-forwarded-for": "198.51.100.1, 203.0.113.9",
    });
    await admin.query("delete from audit_events");
    await admin.query("delete from rate_limits");
  });

  it("logs a sign-in and a sign-out, after the response, with where from", async () => {
    const { signIn } = await actions();
    await expect(signIn({}, credentials("Ada@example.com"))).rejects.toThrow("redirect:/");
    // Nothing yet: the response never waits for it.
    expect(await events()).toEqual([]);
    expect(await settle()).toBe(1);
    const signedIn = await (
      await auth()
    ).api.signInEmail({
      body: { email: "ada@example.com", password: PASSWORD },
      returnHeaders: true,
    });
    afterwards.length = 0;
    requestHeaders.set("cookie", signedIn.headers.get("set-cookie")?.split(";")[0] ?? "");
    await (await auth()).api.signOut({ headers: requestHeaders });
    await settle();
    const [person] = (await admin.query<{ id: string }>("select id from users")).rows;
    const actor = { kind: "user", userId: person?.id, name: "Ada", email: "ada@example.com" };
    const from = { ip: "203.0.113.9", userAgent: "Mozilla/5.0 (test)" };
    expect(await events()).toMatchObject([
      { action: "auth.signed_in", actor, target: null, ...from },
      { action: "auth.signed_out", actor, target: null, ...from },
    ]);
  });

  it("logs a failed sign-in to an account, and nothing for an address without one", async () => {
    const { signIn } = await actions();
    const known = await signIn({}, credentials("ada@example.com", "a wrong password"));
    const knownWork = afterwards.length;
    const unknown = await signIn({}, credentials("nobody@example.com", "a wrong password"));
    // The same answer, with the same work put off: nothing tells the two apart.
    expect(unknown).toEqual({ ...known, email: "nobody@example.com" });
    expect(afterwards.length - knownWork).toBe(knownWork);
    await settle();
    const log = await events();
    expect(log).toMatchObject([
      {
        action: "auth.sign_in_failed",
        actor: { kind: "user", userId: null, name: null, email: null },
        target: { type: "member", label: "Ada" },
        ip: "203.0.113.9",
      },
    ]);
    const { rows } = await admin.query("select * from audit_events");
    expect(JSON.stringify(rows)).not.toMatch(/wrong password|nobody@/);
  });

  it("doesn't call an outage a failed sign-in", async () => {
    const { signInFailed } = await import("../lib/auth-messages.ts");
    expect(signInFailed(new Error("timeout exceeded when trying to connect"))).toBe(false);
    expect(signInFailed({ status: "UNAUTHORIZED" })).toBe(true);
    expect(signInFailed({ status: "FORBIDDEN", body: { code: "EMAIL_NOT_VERIFIED" } })).toBe(true);
    expect(signInFailed({ status: "INTERNAL_SERVER_ERROR" })).toBe(false);
  });

  it("puts nothing off with no plugin", async () => {
    vi.resetModules();
    const kept = registered.splice(0);
    try {
      const { noteSignIn } = await import("../lib/audit-sign-ins.ts");
      noteSignIn("auth.sign_in_failed", { email: "ada@example.com" }, requestHeaders);
      expect(afterwards).toEqual([]);
    } finally {
      registered.push(...kept);
      vi.resetModules();
    }
  });
});
