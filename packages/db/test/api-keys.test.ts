// Query API keys (migration 0012): only a hash is stored, a presented key finds its workspace and
// client scope, revoked or wrong keys find nothing, and each workspace sees only its own keys.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiKeys,
  clients,
  connect,
  createApiKey,
  listApiKeys,
  parseApiKey,
  postgresError,
  revokeApiKey,
  systemDatabase,
  users,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const clientA = randomUUID();
const clientB = randomUUID();

describe("parseApiKey", () => {
  it("reads a key's parts and refuses anything else", () => {
    const secret = "a".repeat(43);
    expect(parseApiKey(`bck_abcdefgh12345678_${secret}`)).toEqual({
      keyId: "abcdefgh12345678",
      secret,
    });
    for (const bad of [
      "",
      `bck_abcdefgh12345678_${secret}x`,
      `bck_ABCDEFGH12345678_${secret}`,
      `xyz_abcdefgh12345678_${secret}`,
      `Bearer bck_abcdefgh12345678_${secret}`,
    ]) {
      expect(parseApiKey(bad), bad).toBeNull();
    }
  });
});

describe.runIf(adminUrl)("API keys", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_api_keys");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    for (const [ws, client] of [
      [A, clientA],
      [B, clientB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: "client",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("stores only a hash, and the key finds its workspace and scope", async () => {
    const all = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "Reporting", clientId: null }),
    );
    const scoped = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "One client", clientId: clientA }),
    );
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        createApiKey(tx, A, { name: "portal", clientId: clientA, targetVisibility: "internal" }),
      ),
    ).rejects.toThrow(RangeError);
    const secret = parseApiKey(all.token)?.secret as string;
    const { rows } = await admin.query<{ secret_hash: string }>("select secret_hash from api_keys");
    expect(JSON.stringify(rows)).not.toContain(secret);

    expect(await system.authenticateApiKey(all.token)).toEqual({
      workspaceId: A,
      keyId: all.keyId,
      clientId: null,
      targetVisibility: "client",
    });
    expect(await system.authenticateApiKey(scoped.token)).toEqual({
      workspaceId: A,
      keyId: scoped.keyId,
      clientId: clientA,
      targetVisibility: "client",
    });
    const [used] = await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, A));
    expect(used?.lastUsedAt).toBeInstanceOf(Date);
  });

  it("finds nothing for a wrong secret, an unknown key or garbage", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", clientId: null }),
    );
    const wrong = `bck_${keyId}_${"b".repeat(43)}`;
    const unknown = token.replace(keyId, "zzzzzzzzzzzzzzzz");
    for (const bad of [wrong, unknown, "nonsense", ""]) {
      expect(await system.authenticateApiKey(bad), bad).toBeNull();
    }
  });

  it("stops a revoked key at once, and revokes only once", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", clientId: null }),
    );
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, A, keyId))).toBe(true);
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, A, keyId))).toBe(false);
    expect(await system.authenticateApiKey(token)).toBeNull();
  });

  it("keeps each workspace's keys to itself", async () => {
    const { keyId } = await conn.tenant.withWorkspace(B, (tx) =>
      createApiKey(tx, B, { name: "b", clientId: null }),
    );
    const seenByA = await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, A));
    expect(seenByA.map((k) => k.keyId)).not.toContain(keyId);
    // A can't revoke, list or write B's keys, nor scope a key to B's client.
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, B, keyId))).toBe(false);
    expect(await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, B))).toEqual([]);
    const intoB = await conn.tenant
      .withWorkspace(A, (tx) => createApiKey(tx, B, { name: "x", clientId: null }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(intoB?.code).toBe("42501");
    const toBsClient = await conn.tenant
      .withWorkspace(A, (tx) => createApiKey(tx, A, { name: "x", clientId: clientB }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(toBsClient?.code).toBe("23503");
    const { rows } = await admin.query(
      "select 1 from api_keys where key_id = $1 and revoked_at is null",
      [keyId],
    );
    expect(rows).toHaveLength(1);
  });

  it("writes last used at most once a minute, and never fails a valid key over it", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", clientId: null }),
    );
    const lastUsed = async () =>
      (
        await admin.query<{ at: Date | null }>(
          "select last_used_at as at from api_keys where key_id = $1",
          [keyId],
        )
      ).rows[0]?.at;
    await system.authenticateApiKey(token);
    const first = await lastUsed();
    expect(first).toBeInstanceOf(Date);
    await system.authenticateApiKey(token);
    expect(await lastUsed()).toEqual(first);
    // Over a minute ago: the next use writes again.
    await admin.query(
      "update api_keys set last_used_at = now() - interval '2 minutes' where key_id = $1",
      [keyId],
    );
    const stale = await lastUsed();
    await system.authenticateApiKey(token);
    expect((await lastUsed())?.getTime()).toBeGreaterThan(stale?.getTime() ?? Infinity);
  });

  it("stops a key scoped to a client once the client is archived", async () => {
    const archived = randomUUID();
    const { token } = await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(clients).values({
        workspaceId: A,
        id: archived,
        name: "old",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      return createApiKey(tx, A, { name: "k", clientId: archived });
    });
    expect(await system.authenticateApiKey(token)).not.toBeNull();
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(clients).set({ archivedAt: new Date() }).where(eq(clients.id, archived)),
    );
    expect(await system.authenticateApiKey(token)).toBeNull();
  });

  it("trims names and refuses blank or overlong ones", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const { keyId } = await createApiKey(tx, A, { name: "  Looker  ", clientId: null });
      expect((await listApiKeys(tx, A)).find((k) => k.keyId === keyId)?.name).toBe("Looker");
      for (const name of ["", "   ", "x".repeat(201)]) {
        await expect(createApiKey(tx, A, { name, clientId: null })).rejects.toThrow(RangeError);
      }
    });
  });

  it("records only a member of the workspace as a key's creator", async () => {
    const outsider = randomUUID();
    await conn.tenant.withUser(outsider, (tx) =>
      tx.insert(users).values({ id: outsider, email: `${outsider}@example.com` }),
    );
    const failed = await conn.tenant
      .withWorkspace(A, (tx) =>
        createApiKey(tx, A, { name: "k", clientId: null, createdBy: outsider }),
      )
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(failed?.code).toBe("23503");
  });

  it("removes a client's scoped keys with the client", async () => {
    const gone = randomUUID();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(clients).values({
        workspaceId: A,
        id: gone,
        name: "gone",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      const { keyId } = await createApiKey(tx, A, { name: "k", clientId: gone });
      await tx.delete(clients).where(eq(clients.id, gone));
      const left = (await tx.select().from(apiKeys)).filter((k) => k.keyId === keyId);
      expect(left).toEqual([]);
    });
  });
});
