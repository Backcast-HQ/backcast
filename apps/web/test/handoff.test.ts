// A sign-in handed over from the shared host to a custom domain (ADR 0063), both ends, against
// Postgres: what a leaked link, an attacker's own link, another site or another domain gets.
import { randomUUID } from "node:crypto";
import {
  connect,
  hashToken,
  newToken,
  systemDatabase,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts, type CustomHost } from "../lib/custom-host.ts";
import { afterSignIn, finishHandoff, startHandoff } from "../lib/handoff.ts";
import {
  handoffStartUrl,
  handoffState,
  isOnward,
  leaveUrl,
  returnPath,
} from "../lib/handoff-paths.ts";

const APP = "https://app.example.com";
const HOST = "reports.agency.example";
const ORIGIN = `https://${HOST}`;
const ELSEWHERE = "reports.other.example";
const [A, B] = [randomUUID(), randomUUID()];
const [ada, mallory, outsider] = [randomUUID(), randomUUID(), randomUUID()];
const at: CustomHost = { host: HOST, origin: ORIGIN, workspaceId: A, slug: "ho-a" };
const other: CustomHost = {
  host: ELSEWHERE,
  origin: `https://${ELSEWHERE}`,
  workspaceId: B,
  slug: "ho-b",
};

describe("where a sign-in goes back to", () => {
  it("is a path on the domain, whatever was asked", () => {
    for (const ok of ["/", "/b/1", "/b/1?x=1&y=//z", "/reports#top", "/authors"]) {
      expect(returnPath(ok)).toBe(ok);
    }
    for (const bad of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "/\t/evil.example",
      "/a\r\nset-cookie: x=1",
      "javascript:alert(1)",
      "b/1",
      "",
      null,
      ["/x"],
      `/${"x".repeat(2000)}`,
      // Round again.
      "/sign-in?next=/x",
      "/auth/handoff",
      "/auth/start?host=x",
    ]) {
      expect(returnPath(bad), String(bad)).toBe("/");
    }
  });

  it("goes on from the page itself only to /auth/start on this host", () => {
    expect(isOnward("/auth/start?host=x&next=%2F")).toBe(true);
    for (const bad of [
      "https://evil.example/auth/start?x",
      "//evil.example/auth/start?",
      "/auth/started?x",
      "/sign-in",
      "javascript:alert(1)",
      ["/auth/start?x"],
      undefined,
    ]) {
      expect(isOnward(bad), String(bad)).toBe(false);
    }
  });

  it("keeps the state on the domain, and one state for a browser's tabs", () => {
    const state = handoffState(undefined);
    expect(handoffState(state)).toBe(state);
    for (const odd of ["", "x", `${state}x`, "a b"]) expect(handoffState(odd)).not.toBe(odd);
    const url = handoffStartUrl(new URL(APP), HOST, state, "//evil.example");
    expect(url.href).not.toContain(state);
    expect(url.searchParams.get("state")).toBe(hashToken(state));
    expect(url.searchParams.get("next")).toBe("/");
  });
});

describe.runIf(adminUrl)("handing a sign-in over", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let logging: boolean;
  const state = newToken();

  const signInAs = async (userId: string) => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, $2, now() + interval '7 days') returning id`,
      [userId, randomUUID()],
    );
    return { userId, signInId: rows[0]?.id ?? "" };
  };
  const start = async (
    who: string | null,
    { host = HOST, hash = hashToken(state), next = "/b/1?x=1" } = {},
  ) => {
    const signedIn = who ? await signInAs(who) : null;
    const query = new URLSearchParams({ host, state: hash, next });
    return startHandoff(new Request(`${APP}/auth/start?${query.toString()}`), {
      system,
      signIn: async () => signedIn,
    });
  };
  const location = (res: Response) => res.headers.get("location") ?? "";
  const tokenIn = (res: Response) => new URL(location(res)).hash.slice(1);
  const finish = (
    token: string | null,
    {
      cookie = `__Host-backcast-handoff=${state}`,
      host = HOST,
      origin = `https://${host}`,
      headers = {},
    }: { cookie?: string; host?: string; origin?: string; headers?: Record<string, string> } = {},
  ) => {
    const body = new URLSearchParams(token === null ? {} : { token }).toString();
    return finishHandoff(
      new Request(`https://${host}/auth/handoff/finish`, {
        method: "POST",
        body,
        headers: {
          host,
          cookie,
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
          "content-length": String(body.length),
          ...headers,
        },
      }),
      {
        system,
        audit: {
          system: async (id) => (logging ? { workspaceId: id, actor: { kind: "system" } } : null),
        },
      },
    );
  };
  const cookiesOf = (res: Response) =>
    Object.fromEntries(
      res.headers.getSetCookie().map((c) => {
        const [pair = "", ...attributes] = c.split("; ");
        const eq = pair.indexOf("=");
        return [pair.slice(0, eq), { value: pair.slice(eq + 1), attributes }];
      }),
    );
  const sessions = async () =>
    (await admin.query<{ user_id: string }>("select user_id from workspace_sessions")).rows;
  const refused = async (res: Response) => {
    expect(res.status).toBe(303);
    expect(location(res)).toBe("/auth/handoff?failed=1");
    expect(res.headers.getSetCookie()).toEqual([]);
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_handoff");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'ho-a'), ($2, 'B', 'ho-b')",
      [A, B],
    );
    await admin.query(
      `insert into users (id, email, name) values ($1, 'ada@example.com', 'Ada'),
         ($2, 'mallory@example.com', 'Mallory'), ($3, 'out@example.com', 'Out')`,
      [ada, mallory, outsider],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'member'), ($2, $3, 'owner'), ($1, $4, 'member')`,
      [A, B, ada, mallory],
    );
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    setCustomHosts(undefined);
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    logging = false;
    vi.stubEnv("BACKCAST_BASE_URL", APP);
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    setCustomHosts({
      match: async (h) => [at, other].find((c) => c.host === h) ?? null,
      originFor: async () => null,
    });
    await admin.query("delete from sessions");
  });

  it("signs in on the domain the browser that asked, with a cookie of the domain's own", async () => {
    const sent = await start(ada);
    expect(sent.status).toBe(303);
    // The token is in the fragment alone.
    const back = new URL(location(sent));
    expect(`${back.origin}${back.pathname}${back.search}`).toBe(`${ORIGIN}/auth/handoff`);
    expect(sent.headers.get("cache-control")).toBe("no-store");
    expect(sent.headers.get("referrer-policy")).toBe("same-origin");

    const res = await finish(tokenIn(sent));
    expect(res.status).toBe(303);
    expect(location(res)).toBe("/b/1?x=1");
    const cookies = cookiesOf(res);
    expect(cookies["__Host-backcast-workspace"]?.attributes).toEqual([
      "Max-Age=1209600",
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      "Secure",
    ]);
    // The state is spent with it.
    expect(cookies["__Host-backcast-handoff"]).toMatchObject({ value: "" });
    expect(cookies["__Host-backcast-handoff"]?.attributes).toContain("Max-Age=0");
    const session = cookies["__Host-backcast-workspace"]?.value ?? "";
    expect(await system.workspaceSessions.active(session, at)).toMatchObject({
      workspaceId: A,
      user: { id: ada },
    });
    expect(await system.workspaceSessions.active(session, other)).toBeNull();
  });

  it("gives a leaked link nothing, and doesn't leave it working for later", async () => {
    const token = tokenIn(await start(ada));
    // Whoever found the link has no state, or a state of their own.
    await refused(await finish(token, { cookie: "" }));
    await refused(await finish(token));
    const again = tokenIn(await start(ada));
    await refused(await finish(again, { cookie: `__Host-backcast-handoff=${newToken()}` }));
    expect(await sessions()).toEqual([]);
  });

  it("never signs anyone in to an attacker's account", async () => {
    // Mallory asks with her own browser's state, and sends the link to someone.
    const hers = newToken();
    const token = tokenIn(await start(mallory, { hash: hashToken(hers) }));
    await refused(await finish(token));
    // Or gets a victim, signed in on the shared host, to open one made with her state: the token
    // goes to the victim's browser, where it's worth nothing, and never to her.
    const victims = tokenIn(await start(ada, { hash: hashToken(hers) }));
    await refused(await finish(victims));
    await refused(await finish(victims, { cookie: `__Host-backcast-handoff=${hers}` }));
    expect(await sessions()).toEqual([]);
  });

  it("works only on the domain it was for", async () => {
    const token = tokenIn(await start(ada));
    await refused(await finish(token, { host: ELSEWHERE }));
    expect((await finish(tokenIn(await start(ada)), { host: "unknown.example" })).status).toBe(404);
    // Nor once the domain is another workspace's, though Ada is in that one too.
    const moved = tokenIn(await start(ada));
    setCustomHosts({
      match: async (h) => (h === HOST ? { ...at, workspaceId: B } : null),
      originFor: async () => null,
    });
    await refused(await finish(moved));
    expect(await sessions()).toEqual([]);
  });

  it("takes no post from another page, and doesn't spend the token on one", async () => {
    const token = tokenIn(await start(ada));
    await refused(await finish(token, { origin: "https://evil.example" }));
    await refused(await finish(token, { origin: "null" }));
    await refused(await finish(token, { origin: APP }));
    await refused(await finish(token, { origin: `http://${HOST}` }));
    await refused(await finish(token, { headers: { "sec-fetch-site": "same-site" } }));
    await refused(await finish(token, { headers: { "sec-fetch-site": "cross-site" } }));
    expect(location(await finish(token))).toBe("/b/1?x=1");
  });

  it("refuses a post with no token, a strange one or far too much", async () => {
    await refused(await finish(null));
    await refused(await finish("x".repeat(43)));
    await refused(await finish("x".repeat(5000)));
    await refused(await finish(tokenIn(await start(ada)), { headers: { "content-length": "" } }));
  });

  it("goes to no address but the matched domain's", async () => {
    for (const host of ["evil.example", "app.example.com", "", `${HOST}@evil.example`]) {
      expect((await start(ada, { host })).status, host).toBe(404);
    }
    expect((await start(ada, { hash: "x" })).status).toBe(404);
    const sent = await start(ada, { next: "https://evil.example/" });
    expect(location(await finish(tokenIn(sent)))).toBe("/");
    setCustomHosts({ match: () => Promise.reject(new Error("down")), originFor: async () => null });
    expect((await start(ada)).status).toBe(503);
  });

  it("sends someone signed out to sign in first, by a path on the shared host", async () => {
    const res = await start(null);
    const to = new URL(location(res), APP);
    expect(location(res)).toMatch(/^\/sign-in\?next=%2Fauth%2Fstart%3F/);
    const next = new URL(to.searchParams.get("next") ?? "", APP);
    expect(Object.fromEntries(next.searchParams)).toEqual({
      host: HOST,
      state: hashToken(state),
      next: "/b/1?x=1",
    });
  });

  it("comes back to the domain for a state when a page there sent the browser without one", async () => {
    const signedIn = await signInAs(ada);
    const go = (host: string) =>
      startHandoff(new Request(`${APP}/auth/start?host=${host}&next=%2Fb%2F1`), {
        system,
        signIn: async () => signedIn,
      });
    expect(location(await go(HOST))).toBe(`${ORIGIN}/sign-in?next=%2Fb%2F1`);
    expect((await go("evil.example")).status).toBe(404);
    expect(leaveUrl(APP, HOST, "https://evil.example")).toBe(
      `${APP}/auth/start?host=${HOST}&next=%2F`,
    );
  });

  it("leaves a sign-in form for the domain itself, by the address that matched", async () => {
    const from = `/auth/start?host=${HOST}&state=x&next=%2Fb%2F1`;
    expect(await afterSignIn(from)).toBe(`${ORIGIN}/sign-in?next=%2Fb%2F1`);
    expect(await afterSignIn(`/auth/start?host=${HOST}&next=//evil.example`)).toBe(
      `${ORIGIN}/sign-in?next=%2F`,
    );
    for (const next of ["/", "/w/acme", "/auth/start?host=evil.example", "/auth/started?host=x"]) {
      expect(await afterSignIn(next)).toBe(next);
    }
  });

  it("tells the domain nothing of someone who isn't a member", async () => {
    const res = await start(outsider);
    expect(location(res)).toBe("/auth/refused");
    expect((await admin.query("select 1 from session_handoffs")).rowCount).toBe(0);
  });

  it("lets a second tab go on where the first one signed in", async () => {
    const [one, two] = [tokenIn(await start(ada)), tokenIn(await start(ada))];
    const first = cookiesOf(await finish(one));
    const held = first["__Host-backcast-workspace"]?.value ?? "";
    // The first tab's sign-in spent the state.
    const res = await finish(two, { cookie: `__Host-backcast-workspace=${held}` });
    expect(location(res)).toBe("/");
    expect(await sessions()).toHaveLength(1);
  });

  it("is logged for the workspace, when it keeps a log", async () => {
    logging = true;
    await finish(tokenIn(await start(ada)));
    const { rows } = await admin.query(
      "select workspace_id, action, actor_user_id from audit_events",
    );
    expect(rows).toEqual([{ workspace_id: A, action: "auth.handed_off", actor_user_id: ada }]);
  });
});
