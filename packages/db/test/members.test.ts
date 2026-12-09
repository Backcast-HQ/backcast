// The membership gate (ADR 0001): a person sees only the workspaces they belong to, and opening
// any other workspace fails before its data is read.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  clients,
  connect,
  getClient,
  listClients,
  memberships,
  NotAMemberError,
  users,
  withMember,
  workspaceExists,
  workspaces,
  workspacesForUser,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const owner = randomUUID(); // member of A only
const other = randomUUID(); // member of B only
const stranger = randomUUID(); // member of nothing
const clientA1 = randomUUID();
const clientA2 = randomUUID();
const archivedA = randomUUID();
const clientB = randomUUID();

const client = (workspaceId: string, id: string, name: string, archived = false) => ({
  workspaceId,
  id,
  name,
  reportingTimeZone: "America/New_York",
  reportingCurrency: "USD",
  ...(archived ? { archivedAt: new Date() } : {}),
});

describe.runIf(adminUrl)("members", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_members");
    conn = connect(db.appUrl, { max: 4 });
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [other, "other@example.com"],
      [stranger, "stranger@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "alpha" });
      await tx
        .insert(clients)
        .values([
          client(A, clientA1, "Zephyr"),
          client(A, clientA2, "Aster"),
          client(A, archivedA, "Old", true),
        ]);
      await tx.insert(memberships).values({ workspaceId: A, userId: owner, role: "owner" });
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Bravo", slug: "bravo" });
      await tx.insert(clients).values(client(B, clientB, "Bravo store"));
      await tx.insert(memberships).values({ workspaceId: B, userId: other, role: "member" });
    });
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("lists only the workspaces a user belongs to", async () => {
    expect(await workspacesForUser(conn.tenant, owner)).toEqual([
      { id: A, name: "Alpha", slug: "alpha", role: "owner" },
    ]);
    expect(await workspacesForUser(conn.tenant, other)).toEqual([
      { id: B, name: "Bravo", slug: "bravo", role: "member" },
    ]);
    expect(await workspacesForUser(conn.tenant, stranger)).toEqual([]);
  });

  it("opens a workspace for a member, with their role", async () => {
    const role = await withMember(conn.tenant, owner, A, async (_tx, r) => r);
    expect(role).toBe("owner");
  });

  it("refuses a workspace the user doesn't belong to, before running anything", async () => {
    let ran = false;
    const attempt = withMember(conn.tenant, owner, B, async () => {
      ran = true;
    });
    await expect(attempt).rejects.toBeInstanceOf(NotAMemberError);
    expect(ran).toBe(false);
    await expect(withMember(conn.tenant, stranger, A, async () => 1)).rejects.toBeInstanceOf(
      NotAMemberError,
    );
  });

  it("shows only this workspace's memberships inside it, even for a member of several", async () => {
    const C = randomUUID();
    await conn.tenant.withWorkspace(C, async (tx) => {
      await tx.insert(workspaces).values({ id: C, name: "Charlie", slug: "charlie" });
      await tx.insert(memberships).values({ workspaceId: C, userId: other, role: "owner" });
    });
    const seen = await withMember(conn.tenant, other, B, (tx) =>
      tx.select({ workspaceId: memberships.workspaceId }).from(memberships),
    );
    expect(seen).toEqual([{ workspaceId: B }]);
  });

  it("lists a workspace's live clients by name, and none of another's", async () => {
    const seen = await withMember(conn.tenant, owner, A, (tx) => listClients(tx));
    expect(seen.map((c) => c.name)).toEqual(["Aster", "Zephyr"]);
    const theirs = await withMember(conn.tenant, other, B, (tx) => listClients(tx));
    expect(theirs.map((c) => c.id)).toEqual([clientB]);
  });

  it("finds a client only in its own workspace", async () => {
    const found = await withMember(conn.tenant, owner, A, (tx) => getClient(tx, clientA1));
    expect(found).toEqual({
      id: clientA1,
      name: "Zephyr",
      reportingCurrency: "USD",
      reportingTimeZone: "America/New_York",
    });
    // B's client id, asked for inside A: RLS hides it.
    expect(await withMember(conn.tenant, owner, A, (tx) => getClient(tx, clientB))).toBeNull();
    expect(await withMember(conn.tenant, owner, A, (tx) => getClient(tx, archivedA))).toBeNull();
  });

  it("tells whether a workspace exists", async () => {
    expect(await workspaceExists(conn.tenant, A)).toBe(true);
    expect(await workspaceExists(conn.tenant, randomUUID())).toBe(false);
  });

  it("adds a member once, keeping the first role", async () => {
    await conn.tenant.withWorkspace(B, async (tx) => {
      await addMember(tx, B, stranger, "member");
      await addMember(tx, B, stranger, "owner");
    });
    expect(await workspacesForUser(conn.tenant, stranger)).toEqual([
      { id: B, name: "Bravo", slug: "bravo", role: "member" },
    ]);
  });

  it("can't add a member to another workspace from inside one", async () => {
    await expect(
      conn.tenant.withWorkspace(A, (tx) => addMember(tx, B, owner, "owner")),
    ).rejects.toThrow();
  });
});
