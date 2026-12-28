// A host's memberScopes service (ADR 0060), through a fake plugin, and the actions that ask it,
// against Postgres: with no plugin, or one that says no or fails, nobody can be newly held to some
// brands or made a client; the scopes there are still hold, and can still be made less.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createApiKey,
  getMembership,
  invitations,
  listInvitations,
  memberships,
  setMemberAccess,
  users,
  withMember,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { definePlugin, type BackcastPlugin, type HostWorkspace } from "@backcast/plugin-api";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const registered = vi.hoisted((): BackcastPlugin[] => []);
const now = vi.hoisted(() => ({ me: "", conn: null as Connection | null }));
const A = randomUUID();
const SLUG = `scopes-${A.slice(0, 8)}`;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("../lib/db.ts", () => ({ getDb: () => now.conn, getSystemDb: vi.fn() }));
vi.mock("../lib/session.ts", () => {
  const me = async () => ({
    id: now.me,
    email: "me@example.com",
    name: "Me",
    own: false,
    onlyWorkspace: null,
    sso: null,
  });
  return { requireUser: me, currentUser: me };
});

const host = (memberScopes: (w: HostWorkspace) => boolean | Promise<boolean>) => {
  const asked = vi.fn(memberScopes);
  registered.push(definePlugin({ name: "scopes", services: { memberScopes: asked } }));
  return asked;
};
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

beforeEach(() => {
  vi.resetModules();
  registered.length = 0;
});

describe("the memberScopes service", () => {
  const offered = async () =>
    (await import("../lib/plugins.ts")).memberScopesOffered({
      id: A,
      slug: SLUG,
      // Nothing else about the workspace is the host's to be told.
      ...({ name: "Secret" } as object),
    });

  it("offers nothing without a plugin", async () => {
    expect(await offered()).toBe(false);
  });

  it("offers scopes when the host says true, and only true", async () => {
    const asked = host(() => true);
    expect(await offered()).toBe(true);
    expect(asked).toHaveBeenCalledWith({ id: A, slug: SLUG });
    registered.length = 0;
    vi.resetModules();
    host(() => "yes" as never);
    expect(await offered()).toBe(false);
  });

  it("fails closed when the host throws, or never answers", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    host(() => Promise.reject(new Error("down")));
    expect(await offered()).toBe(false);
    const { askMemberScopes } = await import("@backcast/plugin-api");
    await expect(
      askMemberScopes(() => new Promise(() => {}), { id: A, slug: SLUG }, 20),
    ).rejects.toThrow(/longer than 20 ms/);
    quiet.mockRestore();
  });
});

describe.runIf(adminUrl)("inviting and changing access", () => {
  const [acorn, birch, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];
  const [owner, admin, sam] = [randomUUID(), randomUUID(), randomUUID()];
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const access = () => inA((tx) => getMembership(tx, sam));
  const actions = () => import("../app/(app)/w/[slug]/settings/members/actions.ts");
  const change = async (fields: Record<string, string | string[]>, who = sam) =>
    (await actions()).changeAccess(SLUG, who, {}, form(fields));
  const invite = async (fields: Record<string, string | string[]>) =>
    (await actions()).inviteMember(SLUG, {}, form(fields));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_scopes");
    conn = connect(db.appUrl, { max: 3 });
    now.conn = conn;
    for (const [id, name] of [
      [owner, "owner"],
      [admin, "admin"],
      [sam, "sam"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) =>
        tx.insert(users).values({ id, email: `${name}@example.com`, name }),
      );
    }
    const brand = (workspaceId: string, id: string, name: string) => ({
      workspaceId,
      id,
      name,
      reportingTimeZone: "UTC",
      reportingCurrency: "USD",
    });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: SLUG });
      await tx.insert(brands).values([brand(A, acorn, "Acorn"), brand(A, birch, "Birch")]);
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: admin, role: "admin" },
        { workspaceId: A, userId: sam, role: "member" },
      ]);
    });
    const B = randomUUID();
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Beta", slug: `b-${B.slice(0, 8)}` });
      await tx.insert(brands).values(brand(B, elsewhere, "Elsewhere"));
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  beforeEach(async () => {
    now.me = owner;
    await inA(async (tx) => {
      await tx.update(invitations).set({ revokedAt: new Date() });
      await setMemberAccess(tx, sam, { role: "member", brandIds: null });
    });
  });

  it("refuses new scopes and clients without a plugin, and works as before", async () => {
    const some = { role: "member", scope: "some", brands: [acorn] };
    expect(await change(some)).toEqual({
      field: "brands",
      error: expect.stringMatching(/isn't available/),
    });
    expect(await invite({ email: "x@example.com", ...some })).toMatchObject({ field: "brands" });
    expect(await invite({ email: "x@example.com", role: "client", brands: [acorn] })).toMatchObject(
      { field: "brands" },
    );
    expect(await inA((tx) => listInvitations(tx))).toEqual([]);
    expect(await access()).toEqual({ role: "member", brandIds: null });
    // The forms as they are with no plugin: a role alone.
    expect((await invite({ email: "y@example.com", role: "member" })).link).toBeTruthy();
    const changeRole = (await actions()).changeRole;
    expect(await changeRole(SLUG, sam, {}, form({ role: "admin" }))).toEqual({
      done: "sam is now an admin.",
    });
    // Nor does the old form make a client, whoever crafts it.
    expect(await changeRole(SLUG, sam, {}, form({ role: "client" }))).toHaveProperty("error");
  });

  it("invites a client with brands, when the host offers it", async () => {
    host(() => true);
    now.me = admin;
    const made = await invite({ email: "cleo@example.com", role: "client", brands: [birch] });
    expect(made.link).toBeTruthy();
    expect(await inA((tx) => listInvitations(tx))).toMatchObject([
      { email: "cleo@example.com", role: "client", brands: [{ name: "Birch" }] },
    ]);
    // Never every brand, none, or another workspace's.
    for (const brandIds of [[], [elsewhere]]) {
      expect(
        await invite({ email: "z@example.com", role: "client", scope: "some", brands: brandIds }),
      ).toMatchObject({ field: "brands" });
    }
  });

  it("holds someone to brands, and says what they made that stopped", async () => {
    host(() => true);
    await inA(async (tx) => {
      await setMemberAccess(tx, sam, { role: "admin", brandIds: null });
      await createApiKey(tx, A, { name: "every", brandId: null, createdBy: sam });
    });
    expect(await change({ role: "member", scope: "some", brands: [acorn] })).toEqual({
      done: "Access for sam saved. 1 API key they made stopped working.",
    });
    expect(await access()).toEqual({ role: "member", brandIds: [acorn] });
    expect(await change({ role: "client", scope: "some", brands: [birch] })).toEqual({
      done: "Access for sam saved.",
    });
    expect(await access()).toEqual({ role: "client", brandIds: [birch] });
  });

  it("says nothing was changed when what they're making won't finish", async () => {
    host(() => true);
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    let started = () => {};
    const making = new Promise<void>((resolve) => (started = resolve));
    const done = withMember(conn.tenant, sam, A, () => (started(), held), { hold: true });
    await making;
    const outcome = await change({ role: "member", scope: "some", brands: [acorn] });
    go();
    await done;
    expect(outcome).toEqual({ error: expect.stringMatching(/^Nothing was changed.*Try again\.$/) });
    expect(await access()).toEqual({ role: "member", brandIds: null });
  }, 20_000);

  it("lets only owners change access, and keeps one", async () => {
    host(() => true);
    const some = { role: "member", scope: "some", brands: [acorn] };
    expect(await change(some, owner)).toEqual({ error: expect.stringMatching(/needs an owner/) });
    now.me = admin;
    expect(await change(some)).toEqual({ error: expect.stringMatching(/Only owners/) });
    now.me = sam;
    expect(await change({ role: "owner" })).toEqual({
      error: expect.stringMatching(/Only owners/),
    });
    expect(await access()).toEqual({ role: "member", brandIds: null });
  });

  it("keeps scopes in force once the host stops offering them, and lets an owner undo them", async () => {
    await inA((tx) => setMemberAccess(tx, sam, { role: "client", brandIds: [acorn, birch] }));
    host(() => false);
    const seen = await withMember(conn.tenant, sam, A, (tx) => tx.select().from(brands), {
      clients: "read",
    });
    expect(seen).toHaveLength(2);
    expect(await change({ role: "client", scope: "some", brands: [acorn] })).toMatchObject({
      done: "Access for sam saved.",
    });
    expect(await change({ role: "client", scope: "some", brands: [birch] })).toHaveProperty(
      "error",
    );
    expect(await change({ role: "member" })).toMatchObject({
      done: "Access for sam saved.",
    });
    expect(await access()).toEqual({ role: "member", brandIds: null });
  });

  it("refuses a client every action here but leaving", async () => {
    host(() => true);
    await inA((tx) => setMemberAccess(tx, sam, { role: "client", brandIds: [acorn] }));
    now.me = sam;
    const refused = { error: expect.stringMatching(/not change anything/) };
    expect(await change({ role: "owner" })).toEqual(refused);
    expect(await invite({ email: "friend@example.com", role: "admin" })).toMatchObject(refused);
    const remove = (await actions()).removeFromWorkspace;
    expect(await remove(SLUG, owner, {}, form({}))).toEqual(refused);
    await expect(remove(SLUG, sam, {}, form({}))).rejects.toThrow(/redirect:/);
    expect(await access()).toBeNull();
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: sam, role: "member" }),
    );
  });
});
