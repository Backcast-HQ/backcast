// A session as a member (ADR 0030) has exactly that member's access (ADR 0060): their brands if
// they're held to some, and nothing to change if they're a client, even in a session started with
// `write`. Real sessions against Postgres; only the request and its cookies are faked.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  getBrand,
  listBrands,
  listMembers,
  memberships,
  newOperateAsToken,
  setMemberAccess,
  startOperateAs,
  systemDatabase,
  users,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_REFUSAL } from "../lib/clients.ts";
import { operateAsCookieName } from "../lib/operate-as-cookie.ts";
import { asError, workspaceAction } from "../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../lib/workspace.ts";

const request = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  conn: null as unknown,
  system: null as unknown,
}));
vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      request.jar.has(name) ? { name, value: request.jar.get(name) } : undefined,
    has: (name: string) => request.jar.has(name),
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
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
  getAuth: () => ({ api: { getSession: async () => null } }),
}));
vi.mock("../lib/db.ts", () => ({
  getDb: () => request.conn,
  getSystemDb: () => request.system,
  getVault: () => ({}),
}));

const A = randomUUID();
const SLUG = `oas-${A.slice(0, 8)}`;
const [acorn, birch] = [randomUUID(), randomUUID()];
const [owner, mina] = [randomUUID(), randomUUID()];

describe.runIf(adminUrl)("a session as someone with less than every brand", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const hold = (role: "member" | "client", brandIds: string[]) =>
    conn.tenant.withWorkspace(A, (tx) => setMemberAccess(tx, mina, { role, brandIds }));

  /** Starts a session as Mina and opens its link, as the staff member's browser does. */
  async function operate(write: boolean) {
    const { linkToken } = await conn.tenant.withWorkspace(A, (tx) =>
      startOperateAs(tx, "@example/support", {
        workspaceId: A,
        userId: mina,
        staff: { name: "Sasha", email: "sasha@host.example" },
        reason: "Ticket 1",
        write,
      }),
    );
    const cookie = newOperateAsToken();
    expect(await system.operateAs.redeem(linkToken, cookie)).not.toBeNull();
    request.jar.set(operateAsCookieName(), cookie);
  }

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_operate_scope");
    conn = connect(db.appUrl, { max: 3 });
    system = systemDatabase(db.systemUrl);
    request.conn = conn;
    request.system = system;
    for (const [id, name] of [
      [owner, "Olive"],
      [mina, "Mina"],
    ] as const) {
      const email = `${name.toLowerCase()}@example.com`;
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email, name }));
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: SLUG });
      for (const [id, name] of [
        [acorn, "Acorn"],
        [birch, "Birch"],
      ] as const) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: mina, role: "member" },
      ]);
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  beforeEach(() => request.jar.clear());

  it("sees a member's brands and no others, and follows a change while it runs", async () => {
    await hold("member", [acorn]);
    await operate(true);
    const ctx = await requireWorkspace(SLUG);
    expect(ctx.user).toMatchObject({ id: mina, own: false });
    await inWorkspace(ctx, async (tx) => {
      expect((await listBrands(tx)).map((b) => b.name)).toEqual(["Acorn"]);
      expect(await getBrand(tx, birch)).toBeNull();
    });
    await hold("member", [birch]);
    const now = await inWorkspace(ctx, (tx) => listBrands(tx));
    expect(now.map((b) => b.name)).toEqual(["Birch"]);
  });

  it("reads as a client reads, and changes nothing, even with write", async () => {
    await hold("client", [acorn]);
    for (const write of [false, true]) {
      await operate(write);
      const ctx = await requireWorkspace(SLUG);
      expect(ctx.workspace.role).toBe("client");
      // Every page but the ones that let clients in, and nobody's name on those.
      await expect(inWorkspace(ctx, (tx) => listBrands(tx))).rejects.toThrow("not-found");
      await inWorkspace(
        ctx,
        async (tx) => {
          expect((await listBrands(tx)).map((b) => b.name)).toEqual(["Acorn"]);
          expect((await listMembers(tx)).map((m) => m.name)).toEqual(["Mina"]);
        },
        { clients: "read" },
      );
      await expect(
        inWorkspace(ctx, (tx) => tx.update(brands).set({ name: "Changed" }), { clients: "read" }),
      ).rejects.toThrow();

      // An action a session with write may run is still refused for a client.
      const ran = vi.fn(async (_slug: string) => ({ error: "" }));
      const { error } = await workspaceAction(asError, ran, { operateAs: "write" })(SLUG);
      expect(error).toMatch(write ? CLIENT_REFUSAL : /read-only mode/);
      // And leaving, a client's one change, is theirs to make and never a session's.
      const leaving = workspaceAction(asError, ran, { allowClients: () => true });
      expect((await leaving(SLUG)).error).toMatch(/viewing as Mina/);
      expect(ran).not.toHaveBeenCalled();
    }
  });
});
