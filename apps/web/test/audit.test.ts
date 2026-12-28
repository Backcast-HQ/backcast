// The audit log through the web app (ADR 0061): a small plugin turns it on, and the real server
// actions run against Postgres. Who acted, what a "no" or a broken hook does, and that with no
// plugin nothing is asked or written. Requests, cookies and Better Auth are faked.
import {
  auditServices,
  connect,
  createInvitation,
  newOperateAsToken,
  startOperateAs,
  systemDatabase,
  type AuditEvent,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { definePlugin, type BackcastPlugin, type HostServices } from "@backcast/plugin-api";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
let jar = new Map<string, string>();
let signedIn: { id: string; email: string; name: string } | null = null;
let conn: Connection;
let system: SystemDatabase;

vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../lib/auth.ts", () => ({
  getAuth: () => ({
    api: { getSession: async () => (signedIn ? { session: {}, user: signedIn } : null) },
  }),
}));
vi.mock("../lib/db.ts", () => ({
  getDb: () => conn,
  getSystemDb: () => system,
  getVault: () => ({}),
}));

describe.runIf(adminUrl)("the audit log in the web app", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let ws: string;
  let slug: string;
  let brand: string;
  let owner: { id: string; email: string; name: string };
  let bo: { id: string; email: string; name: string };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_audit");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  const user = async (name: string) => {
    const person = { id: randomUUID(), email: `${name}-${slug}@example.com`.toLowerCase(), name };
    await admin.query("insert into users (id, email, name) values ($1, $2, $3)", [
      person.id,
      person.email,
      name,
    ]);
    return person;
  };

  beforeEach(async () => {
    vi.resetModules();
    registered.length = 0;
    jar = new Map();
    ws = randomUUID();
    brand = randomUUID();
    slug = `w-${ws.slice(0, 8)}`;
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', $2)", [ws, slug]);
    owner = await user("Ada");
    bo = await user("Bo");
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $2, 'owner'), ($1, $3, 'admin')`,
      [ws, owner.id, bo.id],
    );
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'Harbor Tea', 'UTC', 'USD')`,
      [ws, brand],
    );
    signedIn = owner;
  });

  const plugin = (auditLog: NonNullable<HostServices["auditLog"]>) =>
    registered.push(definePlugin({ name: "@example/audit", services: { auditLog } }));
  /** The log as the plugin reads it, oldest first. */
  const events = async (): Promise<AuditEvent[]> =>
    (
      await auditServices(
        () => conn.tenant,
        () => system,
      ).list(ws)
    ).events.reverse();
  const form = (values: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(values)) f.set(k, v);
    return f;
  };
  const members = () => import("../app/(app)/w/[slug]/settings/members/actions.ts");
  const setRole = async (role: string) =>
    (await members()).changeRole(slug, bo.id, {}, form({ role }));
  const boRole = async () =>
    (
      await admin.query<{ role: string }>(
        "select role from memberships where workspace_id = $1 and user_id = $2",
        [ws, bo.id],
      )
    ).rows[0]?.role;

  it("writes who changed what, asking the plugin once for a run of changes", async () => {
    const asked: unknown[] = [];
    plugin((w) => {
      asked.push(w);
      return true;
    });
    expect(await setRole("member")).toEqual({ done: "Bo is now a member." });
    expect(await setRole("admin")).toEqual({ done: "Bo is now an admin." });
    expect(asked).toEqual([{ id: ws, slug }]);
    const actor = { kind: "user", userId: owner.id, name: "Ada", email: owner.email };
    const target = { type: "member", id: bo.id, label: "Bo" };
    expect(await events()).toMatchObject([
      { action: "member.role_changed", actor, target, summary: "Made someone a member." },
      { action: "member.role_changed", actor, target, summary: "Made someone an admin." },
    ]);
  });

  it("writes nothing when the plugin says no, or the action refuses", async () => {
    plugin(async () => false);
    await setRole("member");
    expect(await boRole()).toBe("member");
    expect(await events()).toEqual([]);

    vi.resetModules();
    registered.length = 0;
    plugin(() => true);
    signedIn = bo;
    expect(await setRole("owner")).toEqual({ error: "Only owners can change roles." });
    signedIn = owner;
    const leave = (await members()).removeFromWorkspace;
    expect(await leave(slug, owner.id, {}, form({}))).toMatchObject({
      error: expect.stringContaining("needs an owner") as string,
    });
    expect(await events()).toEqual([]);
  });

  it("writes nothing with no plugin", async () => {
    await setRole("member");
    expect(await boRole()).toBe("member");
    expect(await events()).toEqual([]);
  });

  it("lets a change through when the plugin fails, and keeps its event", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    plugin(() => {
      throw new Error("a secret detail");
    });
    expect(await setRole("member")).toEqual({ done: "Bo is now a member." });
    expect(await boRole()).toBe("member");
    expect(await events()).toMatchObject([{ action: "member.role_changed" }]);
    expect(error.mock.calls).toEqual([["The host's auditLog service failed:", "Error"]]);
    error.mockRestore();
  });

  it("asks before the transaction, holding no locks while the plugin answers", async () => {
    const open: number[] = [];
    plugin(async () => {
      const { rows } = await admin.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
         where datname = current_database() and usename = 'backcast_app'
           and state like 'idle in transaction%'`,
      );
      open.push(rows[0]?.n ?? -1);
      return true;
    });
    await setRole("member");
    expect(open).toEqual([0]);
  });

  it("names a host's staff, viewing as the member they acted as", async () => {
    plugin(() => true);
    const session = await conn.tenant.withWorkspace(ws, (tx) =>
      startOperateAs(tx, "@example/audit", {
        workspaceId: ws,
        userId: owner.id,
        staff: { name: "Sam", email: "sam@host.example" },
        reason: "Ticket 1",
        write: true,
      }),
    );
    const cookie = newOperateAsToken();
    await system.operateAs.redeem(session.linkToken, cookie);
    jar.set((await import("../lib/operate-as-cookie.ts")).operateAsCookieName(), cookie);
    // The browser's own sign-in is someone else's, and never named.
    signedIn = bo;
    const { saveBrandSettings } =
      await import("../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts");
    expect(await saveBrandSettings(slug, brand, {}, form({ name: "Harbor" }))).toMatchObject({
      done: "Brand name saved.",
    });
    expect((await events()).filter((e) => e.action === "brand.changed")).toMatchObject([
      {
        actor: {
          kind: "staff",
          staffEmail: "sam@host.example",
          userId: owner.id,
          name: "Ada",
          email: owner.email,
        },
        target: { type: "brand", id: brand, label: "Harbor" },
      },
    ]);
  });

  it("logs joining by invitation, in the workspace joined", async () => {
    plugin(() => true);
    const cy = await user("Cy");
    const invite = () =>
      conn.tenant.withWorkspace(ws, (tx) =>
        createInvitation(tx, {
          workspaceId: ws,
          email: cy.email,
          role: "member",
          invitedBy: owner.id,
        }),
      );
    const { token } = await invite();
    const { acceptInvite } = await import("../app/(auth)/invite/[token]/actions.ts");
    signedIn = bo;
    expect(await acceptInvite(token, {})).toMatchObject({
      error: expect.stringContaining("different email") as string,
    });
    expect(await events()).toEqual([]);
    signedIn = cy;
    await expect(acceptInvite(token, {})).rejects.toThrow("redirect:");
    expect(await acceptInvite(token, {})).toMatchObject({ error: expect.any(String) as string });
    expect(await events()).toMatchObject([
      {
        action: "member.joined",
        actor: { kind: "user", userId: cy.id, name: "Cy", email: cy.email },
        target: { type: "member", id: cy.id, label: cy.email },
      },
    ]);
  });
});
