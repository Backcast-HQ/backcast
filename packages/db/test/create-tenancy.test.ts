// Creating workspaces and brands through the app role, under RLS: the creator owns a new
// workspace, and a brand lands only in the workspace whose transaction adds it.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createBrand,
  createWorkspace,
  listBrands,
  lockActiveBrandCount,
  memberships,
  NotAMemberError,
  postgresError,
  SlugTakenError,
  users,
  withMember,
  workspaces,
  workspacesForUser,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const alice = randomUUID();
const bob = randomUUID();
const NEW_BRAND = {
  name: "Harbour Tea",
  reportingTimeZone: "Europe/London",
  reportingCurrency: "GBP",
};

describe.runIf(adminUrl)("creating workspaces and brands", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_create_tenancy");
    conn = connect(db.appUrl, { max: 4 });
    for (const [id, email] of [
      [alice, "alice@example.com"],
      [bob, "bob@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("makes the creator the owner of a new workspace, and no one else a member", async () => {
    const created = await createWorkspace(conn.tenant, alice, { name: "Alpha", slug: "alpha" });
    expect(created).toMatchObject({ name: "Alpha", slug: "alpha", role: "owner" });
    expect(await workspacesForUser(conn.tenant, alice)).toEqual([created]);
    expect(await workspacesForUser(conn.tenant, bob)).toEqual([]);
    const members = await withMember(conn.tenant, alice, created.id, (tx) =>
      tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships),
    );
    expect(members).toEqual([{ userId: alice, role: "owner" }]);
  });

  it("refuses a slug another workspace has, and leaves nothing behind", async () => {
    await expect(
      createWorkspace(conn.tenant, bob, { name: "Not Alpha", slug: "alpha" }),
    ).rejects.toBeInstanceOf(SlugTakenError);
    expect(await workspacesForUser(conn.tenant, bob)).toEqual([]);
  });

  it("refuses a slug the column's check doesn't allow", async () => {
    const attempt = createWorkspace(conn.tenant, bob, { name: "Bad", slug: "-Bad Slug-" });
    await expect(attempt).rejects.toSatisfy((e) => postgresError(e)?.code === "23514");
    expect(await workspacesForUser(conn.tenant, bob)).toEqual([]);
  });

  it("adds a brand to the member's workspace only", async () => {
    const a = await createWorkspace(conn.tenant, alice, { name: "Aster", slug: "aster" });
    const b = await createWorkspace(conn.tenant, bob, { name: "Bravo", slug: "bravo" });
    const added = await withMember(conn.tenant, alice, a.id, (tx) =>
      createBrand(tx, a.id, NEW_BRAND),
    );
    expect(added).toMatchObject(NEW_BRAND);
    expect(added.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await withMember(conn.tenant, alice, a.id, (tx) => listBrands(tx))).toEqual([added]);
    // Bob's workspace doesn't see it.
    expect(await withMember(conn.tenant, bob, b.id, (tx) => listBrands(tx))).toEqual([]);
  });

  it("can't add a brand to another workspace from inside one", async () => {
    const a = await createWorkspace(conn.tenant, alice, { name: "Ash", slug: "ash" });
    const b = await createWorkspace(conn.tenant, bob, { name: "Birch", slug: "birch" });
    const attempt = withMember(conn.tenant, alice, a.id, (tx) => createBrand(tx, b.id, NEW_BRAND));
    await expect(attempt).rejects.toSatisfy((e) => postgresError(e)?.code === "42501");
    expect(await withMember(conn.tenant, bob, b.id, (tx) => listBrands(tx))).toEqual([]);
  });

  it("can't add a brand to a workspace the user isn't in", async () => {
    const b = await createWorkspace(conn.tenant, bob, { name: "Beech", slug: "beech" });
    let ran = false;
    const attempt = withMember(conn.tenant, alice, b.id, (tx) => {
      ran = true;
      return createBrand(tx, b.id, NEW_BRAND);
    });
    await expect(attempt).rejects.toBeInstanceOf(NotAMemberError);
    expect(ran).toBe(false);
  });

  it("refuses a time zone that isn't a tz database name", async () => {
    const a = await createWorkspace(conn.tenant, alice, { name: "Alder", slug: "alder" });
    const attempt = withMember(conn.tenant, alice, a.id, (tx) =>
      createBrand(tx, a.id, { ...NEW_BRAND, reportingTimeZone: "Mars/Olympus" }),
    );
    await expect(attempt).rejects.toSatisfy((e) => postgresError(e)?.code === "23514");
    const rows = await conn.tenant.withWorkspace(a.id, (tx) => tx.select().from(brands));
    expect(rows).toEqual([]);
    const ws = await conn.tenant.withWorkspace(a.id, (tx) => tx.select().from(workspaces));
    expect(ws).toHaveLength(1);
  });

  it("counts the active brands under a lock that makes a second add wait", async () => {
    const a = await createWorkspace(conn.tenant, alice, { name: "Larch", slug: "larch" });
    await withMember(conn.tenant, alice, a.id, (tx) => createBrand(tx, a.id, NEW_BRAND));
    const archived = await withMember(conn.tenant, alice, a.id, (tx) =>
      createBrand(tx, a.id, { ...NEW_BRAND, name: "Old Tea" }),
    );
    await conn.tenant.withWorkspace(a.id, (tx) =>
      tx.update(brands).set({ archivedAt: new Date() }).where(eq(brands.id, archived.id)),
    );

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let firstCounted!: () => void;
    const counted = new Promise<void>((resolve) => (firstCounted = resolve));
    const first = withMember(conn.tenant, alice, a.id, async (tx) => {
      const n = await lockActiveBrandCount(tx, a.id);
      firstCounted();
      await gate;
      await createBrand(tx, a.id, { ...NEW_BRAND, name: "Second Tea" });
      return n;
    });
    await counted;
    let secondDone = false;
    const second = withMember(conn.tenant, alice, a.id, (tx) =>
      lockActiveBrandCount(tx, a.id),
    ).finally(() => (secondDone = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondDone).toBe(false);
    release();
    // The archived brand doesn't count; the second count sees the first add once it commits.
    expect(await first).toBe(1);
    expect(await second).toBe(2);
  });

  it("can't lock or count another workspace's brands", async () => {
    const a = await createWorkspace(conn.tenant, alice, { name: "Lime", slug: "lime" });
    const b = await createWorkspace(conn.tenant, bob, { name: "Linden", slug: "linden" });
    await withMember(conn.tenant, bob, b.id, (tx) => createBrand(tx, b.id, NEW_BRAND));
    const attempt = withMember(conn.tenant, alice, a.id, (tx) => lockActiveBrandCount(tx, b.id));
    await expect(attempt).rejects.toThrow("the workspace was not found");
  });
});
