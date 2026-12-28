// HostServices.requireSso (ADR 0064): who it lets in, where, and what stands in when the host can't
// say. The gate alone first, then requireWorkspace against Postgres with only the request faked.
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
import type { BackcastPlugin } from "@backcast/plugin-api";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts } from "../lib/custom-host.ts";
import {
  REQUIRE_SSO_ANSWER_MS,
  REQUIRE_SSO_STALE_MS,
  requireSsoGate,
  type RequireSsoDeps,
} from "../lib/require-sso.ts";
import { setSsoOn } from "../lib/sso-on.ts";
import { asError, workspaceAction } from "../lib/workspace-action.ts";
import { requireWorkspace, ssoMissing } from "../lib/workspace.ts";
import { workspaceSessionCookieName } from "../lib/workspace-session-cookie.ts";

const now = vi.hoisted(() => ({
  required: new Set<string>(),
  host: "app.example.com",
  path: "/",
  jar: new Map<string, string>(),
  signedInAs: null as string | null,
  conn: null as unknown,
  system: null as unknown,
  plugins: [] as unknown[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: now.plugins as BackcastPlugin[] }));
vi.mock("react", async (actual) => ({ ...(await actual<object>()), cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (now.jar.has(name) ? { name, value: now.jar.get(name) } : undefined),
    has: (name: string) => now.jar.has(name),
  }),
  headers: async () => new Headers({ host: now.host, "x-backcast-path": now.path }),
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
    api: {
      getSession: async () =>
        now.signedInAs && {
          user: { id: now.signedInAs, email: "x@customer.example", name: "" },
          session: { id: randomUUID() },
        },
    },
  }),
}));
vi.mock("../lib/db.ts", () => ({
  getDb: () => now.conn,
  getSystemDb: () => now.system,
  getVault: () => ({}),
}));
now.plugins.push({
  name: "@example/sso",
  services: {
    sso: { providerFor: () => null },
    requireSso: (w: { id: string }) => now.required.has(w.id),
  },
});

const ACME = { id: "w1", slug: "acme" };

describe("what the host says", () => {
  const gate = (ask: () => unknown, provider = true) => {
    const clock = { now: 0 };
    const asked = vi.fn(async () => ask());
    const onError = vi.fn();
    const sso = { forMember: async () => (provider ? {} : null) };
    const system = () => ({ sso }) as unknown as ReturnType<RequireSsoDeps["system"]>;
    const required = requireSsoGate({ ask: asked, system, onError, now: () => clock.now });
    return { required: () => required(ACME), asked, onError, clock };
  };

  it("is kept for a minute, and asked once for requests together", async () => {
    let says = true;
    const g = gate(() => says);
    expect(await Promise.all([g.required(), g.required()])).toEqual([true, true]);
    says = false;
    g.clock.now = REQUIRE_SSO_ANSWER_MS - 1;
    expect(await g.required()).toBe(true);
    expect(g.asked).toHaveBeenCalledOnce();
    // As when a plan lapses: open again within the minute.
    g.clock.now = REQUIRE_SSO_ANSWER_MS;
    expect(await g.required()).toBe(false);
  });

  it("stands for five minutes past that when the host fails, whichever it was", async () => {
    for (const last of [true, false]) {
      let up = true;
      const g = gate(() => {
        if (!up) throw new Error("down");
        return last;
      });
      await g.required();
      up = false;
      const over = REQUIRE_SSO_ANSWER_MS + REQUIRE_SSO_STALE_MS;
      for (g.clock.now = REQUIRE_SSO_ANSWER_MS; g.clock.now < over; g.clock.now += 20_000) {
        expect(await g.required()).toBe(last);
      }
      g.clock.now = over + 5_000;
      // Then as the workspace is: it has a provider, so yes.
      expect(await g.required()).toBe(true);
      expect(g.onError).toHaveBeenCalled();
    }
  });

  it("with nothing to go by, is yes where there's a provider and no where there's none", async () => {
    for (const bad of [
      () => {
        throw new Error("down");
      },
      () => "yes",
      () => undefined,
      () => 1,
    ]) {
      expect(await gate(bad, true).required()).toBe(true);
      expect(await gate(bad, false).required()).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("a workspace that asks for its provider", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let providerId: string;
  // Fresh ids each time: the gate keeps its answers for a minute.
  let [ws, other] = ["", ""];
  const slug = () => `rs-${ws.slice(0, 8)}`;
  const people = { owner: randomUUID(), member: randomUUID(), client: randomUUID() };

  /** A session through the provider, on a host. */
  const throughProvider = async (userId: string, host: string) => {
    const token = newToken();
    await admin.query(
      `insert into workspace_sessions
         (token_hash, workspace_id, user_id, host, provider_id, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '1 day')`,
      [hashToken(token), ws, userId, host, providerId],
    );
    now.jar.set(workspaceSessionCookieName(), token);
  };

  beforeAll(async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    db = await migratedDatabase("backcast_web_require_sso");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    now.conn = conn = connect(db.appUrl);
    now.system = system = systemDatabase(db.systemUrl);
    for (const [name, id] of Object.entries(people)) {
      await admin.query("insert into users (id, email) values ($1, $2)", [
        id,
        `${name}@customer.example`,
      ]);
    }
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    setSsoOn(false);
    setCustomHosts(undefined);
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    [ws, other] = [randomUUID(), randomUUID()];
    now.jar.clear();
    now.signedInAs = null;
    now.host = `${slug()}.example.com`;
    now.path = `https://${now.host}/b/1?x=1`;
    setSsoOn(true);
    setCustomHosts(undefined);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'W', $2), ($3, 'O', $4)",
      [ws, slug(), other, `rs-${other.slice(0, 8)}`],
    );
    for (const [role, id] of Object.entries(people)) {
      await admin.query(
        `insert into memberships (workspace_id, user_id, role, all_brands) values ($1, $2, $3, $4)`,
        [ws, id, role, role !== "client"],
      );
      await admin.query(
        `insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')`,
        [other, id],
      );
    }
    const { rows } = await admin.query<{ id: string }>(
      `insert into sso_providers
         (workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, 'p', 'e', 'https://idp.example/', 'c', 'member') returning id`,
      [ws],
    );
    providerId = rows[0]?.id ?? "";
    now.required = new Set([ws]);
  });
  const START = "redirect:https://app.example.com/auth/sso/start?";

  it("sends a member with a full sign-in to it, live sessions included, and back after", async () => {
    now.required.clear();
    now.signedInAs = people.member;
    // Open to them before anyone asked for it.
    expect((await requireWorkspace(`rs-${other.slice(0, 8)}`)).workspace.id).toBe(other);
    now.required.add(ws);
    const to = await requireWorkspace(slug()).catch((e: Error) => e.message);
    expect(String(to).startsWith(START)).toBe(true);
    const query = new URL(String(to).slice("redirect:".length)).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      workspace: slug(),
      next: "/b/1?x=1",
      host: now.host,
    });
    // Their other workspace is open as ever.
    expect((await requireWorkspace(`rs-${other.slice(0, 8)}`)).workspace.id).toBe(other);
  });

  it("asks a client the same, and never an owner", async () => {
    now.signedInAs = people.client;
    await expect(requireWorkspace(slug())).rejects.toThrow(START);
    now.signedInAs = people.owner;
    expect((await requireWorkspace(slug())).workspace.role).toBe("owner");
  });

  it("lets in someone who came through it, on the workspace's host and the shared one", async () => {
    await throughProvider(people.member, now.host);
    expect((await requireWorkspace(slug())).user).toMatchObject({ id: people.member, sso: ws });
    // On the shared host, beside a full sign-in of their own.
    now.host = "app.example.com";
    await throughProvider(people.member, now.host);
    now.signedInAs = people.member;
    const ctx = await requireWorkspace(slug());
    expect(ctx.user).toMatchObject({ onlyWorkspace: null, sso: ws });
    // Someone else's trip to it, in the same browser, is no use to them.
    now.signedInAs = people.client;
    await expect(requireWorkspace(slug())).rejects.toThrow(START);
  });

  it("asks someone on its custom domain who signed in there with a password", async () => {
    const HOST = "reports.agency.example";
    const at = { host: HOST, origin: `https://${HOST}`, workspaceId: ws, slug: slug() };
    setCustomHosts({ match: async (h) => (h === HOST ? at : null), originFor: async () => null });
    const { rows } = await admin.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, $2, now() + interval '1 day') returning id`,
      [people.member, randomUUID()],
    );
    const token = newToken();
    await admin.query(
      `insert into workspace_sessions
         (token_hash, workspace_id, user_id, host, sign_in_id, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '1 day')`,
      [hashToken(token), ws, people.member, HOST, rows[0]?.id],
    );
    now.host = HOST;
    now.path = "/health";
    now.jar.set(workspaceSessionCookieName(), token);
    const to = await requireWorkspace(slug()).catch((e: Error) => e.message);
    const query = new URL(String(to).slice("redirect:".length)).searchParams;
    expect(Object.fromEntries(query)).toEqual({ workspace: slug(), next: "/health", host: HOST });
    await throughProvider(people.member, HOST);
    expect((await requireWorkspace(slug())).user.sso).toBe(ws);
  });

  it("refuses an action as it does a page", async () => {
    const did = vi.fn(async () => ({ error: "" }));
    const action = workspaceAction(asError, async (_slug: string) => did());
    now.signedInAs = people.member;
    await expect(action(slug())).rejects.toThrow(START);
    expect(did).not.toHaveBeenCalled();
    now.signedInAs = people.owner;
    await action(slug());
    expect(did).toHaveBeenCalledOnce();
  });

  it("asks nothing of someone who isn't a member, who learns nothing", async () => {
    now.signedInAs = randomUUID();
    await expect(requireWorkspace(slug())).rejects.toThrow("not-found");
  });

  it("leads to an explanation when sign-in through providers is off altogether", async () => {
    setSsoOn(false);
    now.signedInAs = people.member;
    await expect(requireWorkspace(slug())).rejects.toThrow(
      "redirect:https://app.example.com/auth/sso-needed",
    );
  });

  it("answers for the API routes, which find the workspace themselves", async () => {
    const user = {
      id: people.member,
      email: "",
      name: null,
      own: true,
      onlyWorkspace: null,
      sso: null,
    };
    const workspace = { id: ws, slug: slug(), role: "member" } as never;
    expect(await ssoMissing(user, workspace)).toBe(true);
    expect(await ssoMissing({ ...user, sso: ws }, workspace)).toBe(false);
    expect(await ssoMissing({ ...user, sso: other }, workspace)).toBe(true);
  });
});
