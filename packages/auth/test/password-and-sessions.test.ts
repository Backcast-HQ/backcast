// What becomes of someone's sign-ins, on a workspace's custom domain too (ADR 0063), when their
// password changes or they revoke a sign-in. A domain's session hangs off one full sign-in, so it
// ends exactly when that does. A password is changed only by this package's own functions, which end
// the others (ADR 0065: password-reset.test.ts, ways-to-sign-in.test.ts). Better Auth's routes don't,
// so they must stay closed, and a password changed straight in the database ends nothing.
import { randomUUID } from "node:crypto";
import { startWorkspaceSession, systemDatabase, type SystemDatabase } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth } from "../src/index.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const HOST = "reports.agency.example";

describe.runIf(adminUrl)("a password, and sign-ins on every host", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let pool: pg.Pool;
  let system: SystemDatabase;
  let made: ReturnType<typeof createAuth>;
  let userId: string;
  const workspaceId = randomUUID();
  const at = { host: HOST, workspaceId };

  /** Signs in, as the form does, and from there on the workspace's domain. */
  async function signIn(): Promise<{ cookie: string; domain: string }> {
    const res = await made.auth.api.signInEmail({
      body: { email: "ada@example.com", password: PASSWORD },
      headers: new Headers(),
      asResponse: true,
    });
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const session = await made.auth.api.getSession({ headers: new Headers({ cookie }) });
    const signInId = session?.session.id ?? "";
    const domain = await drizzle(pool).transaction((tx) =>
      startWorkspaceSession(tx, { ...at, userId, signInId }),
    );
    return { cookie, domain: domain ?? "" };
  }
  const post = (path: string, cookie: string, body: object = {}) =>
    made.auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { cookie, origin: BASE, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const full = async (cookie: string) =>
    (await made.auth.api.getSession({ headers: new Headers({ cookie }) })) !== null;
  const onDomain = async (token: string) =>
    (await system.workspaceSessions.active(token, at)) !== null;
  const hash = async () =>
    (await pool.query<{ password: string }>("select password from accounts")).rows[0]?.password;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_auth_password");
    pool = new pg.Pool({ connectionString: db.systemUrl, max: 3 });
    system = systemDatabase(db.systemUrl);
    made = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: "a-test-only-secret-at-least-32-characters",
      baseURL: BASE,
      allowSignUp: async () => true,
    });
    await made.signUpWithPassword(
      { name: "Ada", email: "ada@example.com", password: PASSWORD },
      new Headers(),
    );
    userId = (await pool.query<{ id: string }>("select id from users")).rows[0]?.id ?? "";
    await pool.query("insert into workspaces (id, name, slug) values ($1, 'A', 'pw-a')", [
      workspaceId,
    ]);
    await pool.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [workspaceId, userId],
    );
  }, 120_000);
  afterAll(async () => {
    await made?.close();
    await system?.close();
    await pool?.end();
    await db?.drop();
  });
  beforeEach(() => pool.query("delete from sessions"));

  it("can't be changed or reset by any of Better Auth's routes, signed in or not", async () => {
    const { cookie } = await signIn();
    const before = await hash();
    const newPassword = "another long password entirely";
    for (const [path, body] of [
      ["/change-password", { currentPassword: PASSWORD, newPassword }],
      ["/set-password", { newPassword }],
      ["/request-password-reset", { email: "ada@example.com", redirectTo: "/" }],
      ["/forget-password", { email: "ada@example.com", redirectTo: "/" }],
      ["/reset-password", { newPassword, token: "x" }],
      ["/reset-password?token=x", { newPassword }],
      ["/update-user", { password: newPassword }],
    ] as const) {
      for (const as of [cookie, ""]) {
        const res = await post(path, as, body);
        if (path !== "/update-user") expect(res.status, path).toBeGreaterThanOrEqual(400);
        expect(await hash(), path).toBe(before);
      }
    }
    // No reset was ever started, so there's no token to be had.
    expect((await pool.query("select 1 from verifications")).rowCount).toBe(0);
  });

  it("changed in the database alone, ends no sign-in, there or on a domain", async () => {
    const { cookie, domain } = await signIn();
    await pool.query("update accounts set password = password || 'x'");
    expect(await full(cookie)).toBe(true);
    expect(await onDomain(domain)).toBe(true);
    await pool.query("update accounts set password = left(password, -1)");
  });

  it("goes with the sign-in it came from when that's revoked, and no other", async () => {
    const [one, two] = [await signIn(), await signIn()];
    expect((await post("/revoke-other-sessions", one.cookie)).status).toBe(200);
    expect([await full(one.cookie), await onDomain(one.domain)]).toEqual([true, true]);
    expect([await full(two.cookie), await onDomain(two.domain)]).toEqual([false, false]);

    const three = await signIn();
    expect((await post("/revoke-sessions", one.cookie)).status).toBe(200);
    for (const each of [one, three]) {
      expect([await full(each.cookie), await onDomain(each.domain)]).toEqual([false, false]);
    }
  });
});
