// A session held to one workspace, in the web app (ADR 0063): on a custom domain it's the only thing
// that counts, it opens its workspace and nothing else of the person's, and it's nobody anywhere
// else. Real sessions against Postgres; only the request, Better Auth and the domain are faked.
import { randomUUID } from "node:crypto";
import {
  connect,
  hashToken,
  memberships,
  newToken,
  systemDatabase,
  users,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptInvite } from "../app/(auth)/invite/[token]/actions.ts";
import { signIn, signInWith, signOut, signUp } from "../app/(auth)/actions.ts";
import { GET as whoIsSignedIn } from "../app/api/signed-in/route.ts";
import { openDemo } from "../app/(app)/actions.ts";
import { createWorkspaceAction } from "../app/(app)/create-actions.ts";
import { setCustomHosts, type CustomHost } from "../lib/custom-host.ts";
import { operateAsCookieName } from "../lib/operate-as-cookie.ts";
import { currentUser, requireUser } from "../lib/session.ts";
import { setSsoOn } from "../lib/sso-on.ts";
import { workspaceSessionCookieName } from "../lib/workspace-session-cookie.ts";
import { signedInRecently } from "../lib/workspace-deletion.ts";
import { inWorkspace, myWorkspaces, requireWorkspace } from "../lib/workspace.ts";

const request = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  host: "localhost:3000",
  path: null as string | null,
  conn: null as unknown,
  system: null as unknown,
  betterAuth: null as null | { user: object; session: object },
}));
vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      request.jar.has(name) ? { name, value: request.jar.get(name) } : undefined,
    has: (name: string) => request.jar.has(name),
    delete: (c: string | { name: string }) =>
      request.jar.delete(typeof c === "string" ? c : c.name),
  }),
  headers: async () =>
    new Headers({
      host: request.host,
      ...(request.path ? { "x-backcast-path": request.path } : {}),
    }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("../lib/auth.ts", () => ({
  getAuth: () => ({
    api: { getSession: async () => request.betterAuth, signOut: async () => ({}) },
  }),
  signInProviders: () => [],
}));
vi.mock("../lib/db.ts", () => ({
  getDb: () => request.conn,
  getSystemDb: () => request.system,
  getVault: () => ({}),
}));

const [A, B] = [randomUUID(), randomUUID()];
const slug = { a: `wsa-${A.slice(0, 8)}`, b: `wsb-${B.slice(0, 8)}` };
const ada = randomUUID();
const HOST = "reports.agency.example";
const domain: CustomHost = { host: HOST, origin: `https://${HOST}`, workspaceId: A, slug: slug.a };
// Over https, as custom domains are.
process.env.BACKCAST_BASE_URL = "https://app.example.com";
const COOKIE = workspaceSessionCookieName();
/** The shared host's full address, so the browser really goes there. */
const AWAY = `redirect:https://app.example.com/auth/start?host=${HOST}&next=`;

describe.runIf(adminUrl)("a session held to one workspace", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let pool: pg.Pool;
  let serves: CustomHost | null;

  /** Saves a session as startWorkspaceSession does (packages/db/test tests that). */
  const start = async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, $2, now() + interval '7 days') returning id`,
      [ada, randomUUID()],
    );
    const token = newToken();
    await pool.query(
      `insert into workspace_sessions
         (token_hash, workspace_id, user_id, host, sign_in_id, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '14 days')`,
      [hashToken(token), A, ada, HOST, rows[0]?.id],
    );
    return token;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_ws_session");
    conn = connect(db.appUrl, { max: 3 });
    system = systemDatabase(db.systemUrl);
    pool = new pg.Pool({ connectionString: db.systemUrl, max: 2 });
    request.conn = conn;
    request.system = system;
    const email = "ada@example.com";
    await conn.tenant.withUser(ada, (tx) => tx.insert(users).values({ id: ada, email, name: "" }));
    for (const [id, name] of [
      [A, slug.a],
      [B, slug.b],
    ] as const) {
      await conn.tenant.withWorkspace(id, async (tx) => {
        await tx.insert(workspaces).values({ id, name, slug: name });
        await tx.insert(memberships).values({ workspaceId: id, userId: ada, role: "owner" });
      });
    }
  }, 120_000);

  afterAll(async () => {
    setCustomHosts(undefined);
    await pool?.end();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  beforeEach(() => {
    request.jar.clear();
    request.host = HOST;
    request.path = null;
    request.betterAuth = null;
    serves = domain;
    setCustomHosts({
      match: async (host) => (host === HOST ? serves : null),
      originFor: async () => null,
    });
  });

  it("is that person, in that workspace, and none of their others", async () => {
    request.jar.set(COOKIE, await start());
    expect(await currentUser()).toEqual({
      id: ada,
      email: "ada@example.com",
      name: null,
      own: true,
      onlyWorkspace: A,
      sso: null,
    });
    expect((await myWorkspaces(ada)).map((w) => w.id)).toEqual([A]);
    const ctx = await requireWorkspace(slug.a);
    expect(ctx.workspaces.map((w) => w.id)).toEqual([A]);
    expect(await inWorkspace(ctx, async (_tx, role) => role)).toBe("owner");
    await expect(requireWorkspace(slug.b)).rejects.toThrow("not-found");
    // Nor by another person's id.
    expect(await myWorkspaces(randomUUID())).toEqual([]);
  });

  it("makes no workspace, joins none, and is never a recent sign-in", async () => {
    request.jar.set(COOKIE, await start());
    const form = new FormData();
    form.set("name", "Mine");
    form.set("slug", "mine-now");
    expect(await createWorkspaceAction({}, form)).toMatchObject({ error: /this workspace only/ });
    expect(await acceptInvite("t".repeat(43), {})).toMatchObject({ error: /this workspace only/ });
    await expect(openDemo()).rejects.toThrow("redirect:/");
    expect(await signedInRecently()).toBe(false);
    expect((await pool.query("select 1 from workspaces")).rowCount).toBe(2);
  });

  it("counts for nothing off its domain, the shared host included", async () => {
    request.jar.set(COOKIE, await start());
    for (const host of ["localhost:3000", "app.example.com", "127.0.0.1", `x.${HOST}`]) {
      request.host = host;
      expect(await currentUser(), host).toBeNull();
      expect(await myWorkspaces(ada), host).toEqual([]);
      await expect(requireWorkspace(slug.a), host).rejects.toThrow(/^redirect:/);
    }
  });

  it("stops when its domain stops being its workspace's", async () => {
    request.jar.set(COOKIE, await start());
    expect(await currentUser()).not.toBeNull();
    serves = null;
    expect(await currentUser()).toBeNull();
    // The domain moved to another workspace, one the person is in too.
    serves = { ...domain, workspaceId: B, slug: slug.b };
    expect(await currentUser()).toBeNull();
    // And when whose it is can't be told, nobody is let in.
    setCustomHosts({
      match: () => Promise.reject(new Error("the host is down")),
      originFor: async () => null,
    });
    await expect(currentUser()).rejects.toThrow("the host is down");
  });

  it("is the only thing that counts on a custom domain", async () => {
    // Better Auth's cookie, however it got here: ignored.
    request.betterAuth = {
      user: { id: ada, email: "ada@example.com", name: "Ada" },
      session: { id: randomUUID(), createdAt: new Date() },
    };
    expect(await currentUser()).toBeNull();
    // And an operate-as one.
    request.jar.set(operateAsCookieName(), "x".repeat(43));
    expect(await currentUser()).toBeNull();
    request.jar.set(COOKIE, await start());
    expect(await currentUser()).toMatchObject({ onlyWorkspace: A });
    // Off it, Better Auth's opens everything, as ever.
    request.jar.delete(operateAsCookieName());
    request.host = "localhost:3000";
    expect(await currentUser()).toMatchObject({ onlyWorkspace: null });
    expect(await myWorkspaces(ada)).toHaveLength(2);
  });

  it("takes no password and starts no full sign-in there", async () => {
    const form = new FormData();
    form.set("email", "ada@example.com");
    form.set("password", "correct horse battery staple");
    await expect(signIn({}, form)).rejects.toThrow(`${AWAY}%2F`);
    await expect(signUp({}, form)).rejects.toThrow(`${AWAY}%2F`);
    await expect(signInWith("google", form)).rejects.toThrow(`${AWAY}%2F`);
  });

  it("sends someone signed out to the shared host, with a path to come back to", async () => {
    request.path = "/brands/new?x=1";
    await expect(requireUser("https://elsewhere.example/")).rejects.toThrow(
      `${AWAY}%2Fbrands%2Fnew%3Fx%3D1`,
    );
  });

  it("made through a provider, stops when it's removed or the host stops offering any", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into sso_providers
         (workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, 'p', 'e', 'https://idp.example/', 'c', 'member') returning id`,
      [A],
    );
    const token = newToken();
    await pool.query(
      `insert into workspace_sessions
         (token_hash, workspace_id, user_id, host, provider_id, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '14 days')`,
      [hashToken(token), A, ada, HOST, rows[0]?.id],
    );
    request.jar.set(COOKIE, token);
    setSsoOn(true);
    try {
      expect(await currentUser()).toMatchObject({ onlyWorkspace: A, sso: A });
      setSsoOn(false);
      expect(await currentUser()).toBeNull();
      setSsoOn(true);
      expect(await currentUser()).not.toBeNull();
      // Neither a full sign-in's end nor a new password is anything to it: it has its own rule.
      await pool.query("delete from sessions");
      expect(await currentUser()).not.toBeNull();
      await pool.query("delete from sso_providers");
      expect(await currentUser()).toBeNull();
    } finally {
      setSsoOn(false);
    }
  });

  it("is told to a host's own pages, with the one workspace it opens", async () => {
    const answer = async () =>
      (await whoIsSignedIn(new Request("https://app.example.com/api/signed-in"))).json();
    const { rows } = await pool.query<{ id: string }>(
      `insert into sso_providers
         (workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, 'p', 'e', 'https://idp.example/', 'c', 'member') returning id`,
      [A],
    );
    const session = async (lasts: string) => {
      const token = newToken();
      await pool.query(
        `insert into workspace_sessions
           (token_hash, workspace_id, user_id, host, provider_id, created_at, expires_at)
         values ($1, $2, $3, 'app.example.com', $4, now() - interval '1 day', now() + $5::interval)`,
        [hashToken(token), A, ada, rows[0]?.id, lasts],
      );
      return token;
    };
    const token = await session("1 day");
    const user = { id: ada, email: "ada@example.com", name: null };
    const workspace = { id: A, slug: slug.a };
    const full = (id: string, session: object = {}) => ({
      user: { id, email: "ada@example.com", name: "" },
      session: { id: randomUUID(), ...session },
    });
    request.host = "app.example.com";
    setSsoOn(true);
    try {
      expect(await answer()).toBeNull();
      // Asked inside the host's network too, by the app's address there.
      request.jar.set(COOKIE, token);
      for (const host of ["app.example.com", "web:3000"]) {
        request.host = host;
        expect(await answer()).toEqual({ user, onlyWorkspace: workspace, sso: workspace });
      }
      // A staff session's cookie beside it makes nobody the member it's for.
      request.jar.set(operateAsCookieName(), "x");
      expect(await answer()).toMatchObject({ user, onlyWorkspace: workspace });
      request.jar.delete(operateAsCookieName());
      // A full sign-in opens everything, and is still by the provider when it's the same person.
      request.betterAuth = full(ada);
      expect(await answer()).toEqual({ user, onlyWorkspace: null, sso: workspace });
      const other = randomUUID();
      request.betterAuth = full(other);
      expect(await answer()).toMatchObject({ user: { id: other }, onlyWorkspace: null, sso: null });
      request.betterAuth = full(ada, { impersonatedBy: other });
      expect(await answer()).toBeNull();
      request.betterAuth = null;
      // Not where identity providers are off, nor one that was made for another host.
      setSsoOn(false);
      expect(await answer()).toBeNull();
      setSsoOn(true);
      request.jar.set(COOKIE, await start());
      expect(await answer()).toBeNull();
      request.jar.set(COOKIE, token);
      expect(await answer()).not.toBeNull();
      request.jar.set(COOKIE, await session("-1 second"));
      expect(await answer()).toBeNull();
      request.jar.set(COOKIE, token);
      await pool.query("delete from sso_providers");
      expect(await answer()).toBeNull();
    } finally {
      setSsoOn(false);
      await pool.query("delete from sso_providers");
    }
  });

  it("signs out of both, and forgets the cookie", async () => {
    const token = await start();
    const elsewhere = await start();
    request.jar.set(COOKIE, token);
    await expect(signOut()).rejects.toThrow(`${AWAY}%2F`);
    expect(request.jar.has(COOKIE)).toBe(false);
    expect(await system.workspaceSessions.active(token, domain)).toBeNull();
    expect(await system.workspaceSessions.active(elsewhere, domain)).not.toBeNull();
    // A cookie that isn't this domain's signs nobody out.
    serves = { ...domain, workspaceId: B, slug: slug.b };
    request.jar.set(COOKIE, elsewhere);
    await expect(signOut()).rejects.toThrow(`${AWAY}%2F`);
    expect(await system.workspaceSessions.active(elsewhere, domain)).not.toBeNull();
  });
});
