// Connections and sync state (migration 0004): tenant isolation, same-workspace
// references and the checks that keep credentials sealed.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  connections,
  postgresError,
  syncState,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const clientA = randomUUID();
const clientB = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const connection = (workspaceId: string, clientId: string, id = randomUUID()) => ({
  workspaceId,
  id,
  clientId,
  provider: "shopify",
  externalAccountId: `${id}.myshopify.com`,
  name: "Store",
  config: { apiVersion: "2026-10" },
  accountTimeZone: "America/Chicago",
  accountCurrency: "USD",
});

describe.runIf(adminUrl)("connections, credentials and sync state", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_connections");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, client, c] of [
      [A, "alpha", clientA, connA],
      [B, "bravo", clientB, connB],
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
        await tx.insert(connections).values(connection(ws, client, c));
        await tx
          .insert(syncState)
          .values({ workspaceId: ws, connectionId: c, stream: "orders", cursor: "abc" });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const seen = await conn.tenant.withWorkspace(A, async (tx) => ({
      connections: (await tx.select().from(connections)).map((r) => r.id),
      syncState: (await tx.select().from(syncState)).map((r) => r.connectionId),
    }));
    expect(seen).toEqual({ connections: [connA], syncState: [connA] });
    for (const table of ["connections", "sync_state"]) {
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("rejects writes into another workspace, or pointing at another workspace's rows", async () => {
    // Another workspace's id: RLS refuses the row.
    expect((await asA((tx) => tx.insert(connections).values(connection(B, clientB))))?.code).toBe(
      "42501",
    );
    // Own workspace id, but B's client or connection: the composite foreign key refuses it.
    expect((await asA((tx) => tx.insert(connections).values(connection(A, clientB))))?.code).toBe(
      "23503",
    );
    const pointsAtB = await asA((tx) =>
      tx.insert(syncState).values({ workspaceId: A, connectionId: connB, stream: "orders" }),
    );
    expect(pointsAtB?.code).toBe("23503");
  });

  it("cannot update or delete another workspace's connections or sync state", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const byState = eq(syncState.connectionId, connB);
      const results = [
        await tx
          .update(connections)
          .set({ inReports: false })
          .where(eq(connections.id, connB))
          .returning(),
        await tx.delete(connections).where(eq(connections.id, connB)).returning(),
        await tx.update(syncState).set({ cursor: "x" }).where(byState).returning(),
        await tx.delete(syncState).where(byState).returning(),
      ];
      expect(results).toEqual([[], [], [], []]);
    });
    const still = await conn.tenant.withWorkspace(B, async (tx) => ({
      cursors: (await tx.select().from(syncState)).map((r) => r.cursor),
    }));
    expect(still).toEqual({ cursors: ["abc"] });
  });

  it("keeps updated_at current on update", async () => {
    const [before] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(syncState).where(eq(syncState.connectionId, connA)),
    );
    await raw.query("select pg_sleep(0.01)");
    const [after] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .update(syncState)
        .set({ cursor: "def" })
        .where(eq(syncState.connectionId, connA))
        .returning(),
    );
    expect(after?.updatedAt.getTime()).toBeGreaterThan(before?.updatedAt.getTime() ?? Infinity);
  });

  it("checks currency, zone, provider and stream names", async () => {
    const insert = (over: Record<string, unknown>) =>
      asA((tx) => tx.insert(connections).values({ ...connection(A, clientA), ...over }));
    for (const bad of [
      { accountCurrency: "usd" },
      { accountTimeZone: "" },
      { accountTimeZone: "CST" },
      { accountTimeZone: "UTC+5" },
      { accountTimeZone: "-05:00" },
      { provider: "Shopify" },
    ]) {
      expect((await insert(bad))?.code, JSON.stringify(bad)).toBe("23514");
    }
    expect(await insert({ accountTimeZone: "Asia/Kolkata" })).toBeUndefined();
    expect(await insert({ accountTimeZone: "UTC" })).toBeUndefined();
    expect(await insert({ accountTimeZone: "Etc/GMT+5" })).toBeUndefined();
    expect(await insert({ accountTimeZone: null, accountCurrency: null })).toBeUndefined();
    const badStream = await asA((tx) =>
      tx.insert(syncState).values({ workspaceId: A, connectionId: connA, stream: "Orders" }),
    );
    expect(badStream?.code).toBe("23514");
  });

  it("allows one connection per account per client", async () => {
    const dup = await asA((tx) =>
      tx
        .insert(connections)
        .values({ ...connection(A, clientA), externalAccountId: `${connA}.myshopify.com` }),
    );
    expect(dup?.code).toBe("23505");
  });

  it("removes a client's connections and sync state with the client", async () => {
    const clientId = randomUUID();
    const id = randomUUID();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(clients).values({
        workspaceId: A,
        id: clientId,
        name: "Gone soon",
        reportingTimeZone: "UTC",
        reportingCurrency: "EUR",
      });
      await tx.insert(connections).values(connection(A, clientId, id));
      await tx.insert(syncState).values({ workspaceId: A, connectionId: id, stream: "orders" });
      await tx.delete(clients).where(eq(clients.id, clientId));
      expect(await tx.select().from(syncState).where(eq(syncState.connectionId, id))).toEqual([]);
    });
  });
});
