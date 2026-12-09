// Tenant isolation (ADR 0001): connected as backcast_app, workspace A must never see or change
// workspace B's rows, and with nothing set, nothing is visible.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  memberships,
  postgresError,
  users,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const clientA = randomUUID();
const clientB = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("tenant isolation", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_isolation");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();

    // Everything below is created through the app role, the way the app will do it.
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, client] of [
      [A, "alpha", clientA],
      [B, "bravo", clientB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: `${slug} store`,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(memberships).values({ workspaceId: ws, userId: userA, role: "owner" });
      });
    }
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.insert(memberships).values({ workspaceId: B, userId: userB, role: "member" }),
    );
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows in every table", async () => {
    const seen = await conn.tenant.withWorkspace(A, async (tx) => ({
      workspaces: (await tx.select().from(workspaces)).map((r) => r.id),
      clients: (await tx.select().from(clients)).map((r) => r.id),
      memberships: (await tx.select().from(memberships)).map((r) => r.workspaceId),
    }));
    expect(seen).toEqual({ workspaces: [A], clients: [clientA], memberships: [A] });
  });

  it("shows nothing when no workspace or user is set", async () => {
    for (const table of ["workspaces", "users", "memberships", "clients"]) {
      const { rows } = await raw.query(`select * from ${table}`);
      expect(rows, table).toEqual([]);
    }
  });

  it("lets a user see their own memberships across workspaces, and nobody else's", async () => {
    const mine = await conn.tenant.withUser(userA, (tx) => tx.select().from(memberships));
    expect(mine.map((m) => m.workspaceId).sort()).toEqual([A, B].sort());
    expect(mine.every((m) => m.userId === userA)).toBe(true);
  });

  it("shows a user only their own user row", async () => {
    const seen = await conn.tenant.withUser(userA, (tx) => tx.select().from(users));
    expect(seen.map((u) => u.id)).toEqual([userA]);
  });

  it("does not let a user add themselves to a workspace without that workspace's scope", async () => {
    const f = await failure(
      conn.tenant.withUser(userB, (tx) =>
        tx.insert(memberships).values({ workspaceId: A, userId: userB, role: "owner" }),
      ),
    );
    expect(f?.code).toBe("42501");
  });

  it("rejects writing rows into another workspace", async () => {
    const asA = <T>(fn: Parameters<typeof conn.tenant.withWorkspace<T>>[1]) =>
      failure(conn.tenant.withWorkspace(A, fn));
    const attempts = await Promise.all([
      asA((tx) =>
        tx.insert(clients).values({
          workspaceId: B,
          id: randomUUID(),
          name: "sneaky",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        }),
      ),
      asA((tx) => tx.insert(workspaces).values({ id: B, name: "x", slug: "x" })),
      asA((tx) => tx.insert(memberships).values({ workspaceId: B, userId: userA, role: "admin" })),
    ]);
    for (const f of attempts) expect(f?.code).toBe("42501");
  });

  it("cannot update or delete another workspace's rows", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const updated = await tx
        .update(clients)
        .set({ name: "renamed" })
        .where(eq(clients.id, clientB))
        .returning();
      const deleted = await tx.delete(clients).where(eq(clients.id, clientB)).returning();
      expect([updated, deleted]).toEqual([[], []]);
    });
    const still = await conn.tenant.withWorkspace(B, (tx) =>
      tx.select().from(clients).where(eq(clients.id, clientB)),
    );
    expect(still.map((c) => c.name)).toEqual(["bravo store"]);
  });

  it("cannot move a row into another workspace by updating workspace_id", async () => {
    const f = await failure(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.update(clients).set({ workspaceId: B }).where(eq(clients.id, clientA)),
      ),
    );
    expect(f?.code).toBe("42501");
  });
});
