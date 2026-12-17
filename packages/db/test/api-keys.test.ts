// Query API keys (migration 0012): only a hash is stored, a presented key finds its workspace and
// brand scope, revoked or wrong keys find nothing, and each workspace sees only its own keys. The
// MCP switch and key (migration 0082): one live MCP key, and turning MCP on and off stays in its
// workspace.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiKeys,
  brands,
  connect,
  createApiKey,
  listApiKeys,
  mcpState,
  parseApiKey,
  postgresError,
  revokeApiKey,
  systemDatabase,
  turnOffMcp,
  turnOnMcp,
  users,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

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
    for (const [ws, brand] of [
      [A, brandA],
      [B, brandB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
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
      createApiKey(tx, A, { name: "Reporting", brandId: null }),
    );
    const scoped = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "One brand", brandId: brandA }),
    );
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        createApiKey(tx, A, { name: "portal", brandId: brandA, targetVisibility: "internal" }),
      ),
    ).rejects.toThrow(RangeError);
    const secret = parseApiKey(all.token)?.secret as string;
    const { rows } = await admin.query<{ secret_hash: string }>("select secret_hash from api_keys");
    expect(JSON.stringify(rows)).not.toContain(secret);

    expect(await system.authenticateApiKey(all.token)).toEqual({
      workspaceId: A,
      keyId: all.keyId,
      brandId: null,
      targetVisibility: "shared",
      mcpEnabled: false,
      workspaceSlug: `w${A.slice(0, 8)}`,
      draftsFor: null,
    });
    expect(await system.authenticateApiKey(scoped.token)).toEqual({
      workspaceId: A,
      keyId: scoped.keyId,
      brandId: brandA,
      targetVisibility: "shared",
      mcpEnabled: false,
      workspaceSlug: `w${A.slice(0, 8)}`,
      draftsFor: null,
    });
    const [used] = await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, A));
    expect(used?.lastUsedAt).toBeInstanceOf(Date);
  });

  it("finds nothing for a wrong secret, an unknown key or garbage", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", brandId: null }),
    );
    const wrong = `bck_${keyId}_${"b".repeat(43)}`;
    const unknown = token.replace(keyId, "zzzzzzzzzzzzzzzz");
    for (const bad of [wrong, unknown, "nonsense", ""]) {
      expect(await system.authenticateApiKey(bad), bad).toBeNull();
    }
  });

  it("stops a revoked key at once, and revokes only once", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", brandId: null }),
    );
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, A, keyId))).toBe(true);
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, A, keyId))).toBe(false);
    expect(await system.authenticateApiKey(token)).toBeNull();
  });

  it("keeps each workspace's keys to itself", async () => {
    const { keyId } = await conn.tenant.withWorkspace(B, (tx) =>
      createApiKey(tx, B, { name: "b", brandId: null }),
    );
    const seenByA = await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, A));
    expect(seenByA.map((k) => k.keyId)).not.toContain(keyId);
    // A can't revoke, list or write B's keys, nor scope a key to B's brand.
    expect(await conn.tenant.withWorkspace(A, (tx) => revokeApiKey(tx, B, keyId))).toBe(false);
    expect(await conn.tenant.withWorkspace(A, (tx) => listApiKeys(tx, B))).toEqual([]);
    const intoB = await conn.tenant
      .withWorkspace(A, (tx) => createApiKey(tx, B, { name: "x", brandId: null }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(intoB?.code).toBe("42501");
    const toBsBrand = await conn.tenant
      .withWorkspace(A, (tx) => createApiKey(tx, A, { name: "x", brandId: brandB }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(toBsBrand?.code).toBe("23503");
    const { rows } = await admin.query(
      "select 1 from api_keys where key_id = $1 and revoked_at is null",
      [keyId],
    );
    expect(rows).toHaveLength(1);
  });

  it("writes last used at most once a minute, and never fails a valid key over it", async () => {
    const { token, keyId } = await conn.tenant.withWorkspace(A, (tx) =>
      createApiKey(tx, A, { name: "k", brandId: null }),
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

  it("stops a key scoped to a brand once the brand is archived", async () => {
    const archived = randomUUID();
    const { token } = await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: archived,
        name: "old",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      return createApiKey(tx, A, { name: "k", brandId: archived });
    });
    expect(await system.authenticateApiKey(token)).not.toBeNull();
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(brands).set({ archivedAt: new Date() }).where(eq(brands.id, archived)),
    );
    expect(await system.authenticateApiKey(token)).toBeNull();
  });

  it("trims names and refuses blank or overlong ones", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const { keyId } = await createApiKey(tx, A, { name: "  Looker  ", brandId: null });
      expect((await listApiKeys(tx, A)).find((k) => k.keyId === keyId)?.name).toBe("Looker");
      for (const name of ["", "   ", "x".repeat(201)]) {
        await expect(createApiKey(tx, A, { name, brandId: null })).rejects.toThrow(RangeError);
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
        createApiKey(tx, A, { name: "k", brandId: null, createdBy: outsider }),
      )
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(failed?.code).toBe("23503");
  });

  it("removes a brand's scoped keys with the brand", async () => {
    const gone = randomUUID();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: gone,
        name: "gone",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      const { keyId } = await createApiKey(tx, A, { name: "k", brandId: gone });
      await tx.delete(brands).where(eq(brands.id, gone));
      const left = (await tx.select().from(apiKeys)).filter((k) => k.keyId === keyId);
      expect(left).toEqual([]);
    });
  });

  it("turns MCP on with one live MCP key, regenerates it, and turns it off", async () => {
    const W = randomUUID();
    const brandW = randomUUID();
    await conn.tenant.withWorkspace(W, async (tx) => {
      await tx.insert(workspaces).values({ id: W, name: "w", slug: `m${W.slice(0, 8)}` });
      await tx.insert(brands).values({
        workspaceId: W,
        id: brandW,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
    });
    // Off for a new workspace, with no MCP key.
    expect(await conn.tenant.withWorkspace(W, (tx) => mcpState(tx, W))).toEqual({
      enabled: false,
      key: null,
    });
    const first = await conn.tenant.withWorkspace(W, (tx) => turnOnMcp(tx, W, { brandId: brandW }));
    const on = await conn.tenant.withWorkspace(W, (tx) => mcpState(tx, W));
    expect(on).toMatchObject({
      enabled: true,
      key: { keyId: first.keyId, name: "MCP", purpose: "mcp", brandId: brandW },
    });
    expect(await system.authenticateApiKey(first.token)).toMatchObject({
      workspaceId: W,
      brandId: brandW,
      mcpEnabled: true,
    });
    // Made without Can draft, it drafts for nobody (ADR 0037).
    expect((await system.authenticateApiKey(first.token))?.draftsFor).toBeNull();

    // Regenerating revokes the old key at once.
    const second = await conn.tenant.withWorkspace(W, (tx) => turnOnMcp(tx, W, { brandId: null }));
    expect(await system.authenticateApiKey(first.token)).toBeNull();
    expect(await system.authenticateApiKey(second.token)).toMatchObject({ brandId: null });
    const keys = await conn.tenant.withWorkspace(W, (tx) => listApiKeys(tx, W));
    expect(keys.filter((k) => k.purpose === "mcp" && !k.revokedAt).map((k) => k.keyId)).toEqual([
      second.keyId,
    ]);
    // The database holds it to one live MCP key, whoever writes.
    const twice = await conn.tenant
      .withWorkspace(W, (tx) => createApiKey(tx, W, { name: "MCP", brandId: null, purpose: "mcp" }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(twice?.code).toBe("23505");

    // Off: the MCP key is revoked; another key still works, but says MCP is off.
    const other = await conn.tenant.withWorkspace(W, (tx) =>
      createApiKey(tx, W, { name: "Looker", brandId: null }),
    );
    await conn.tenant.withWorkspace(W, (tx) => turnOffMcp(tx, W));
    expect(await system.authenticateApiKey(second.token)).toBeNull();
    expect(await system.authenticateApiKey(other.token)).toMatchObject({ mcpEnabled: false });
    expect(await conn.tenant.withWorkspace(W, (tx) => mcpState(tx, W))).toEqual({
      enabled: false,
      key: null,
    });
  });

  it("keeps turning MCP on and off to its own workspace", async () => {
    const theirs = await conn.tenant.withWorkspace(B, (tx) => turnOnMcp(tx, B, { brandId: null }));
    // A can't turn B's MCP off, see its MCP key, or make one in B.
    await conn.tenant.withWorkspace(A, (tx) => turnOffMcp(tx, B));
    expect(await system.authenticateApiKey(theirs.token)).toMatchObject({
      workspaceId: B,
      mcpEnabled: true,
    });
    expect(await conn.tenant.withWorkspace(A, (tx) => mcpState(tx, B))).toEqual({
      enabled: false,
      key: null,
    });
    const intoB = await conn.tenant
      .withWorkspace(A, (tx) => turnOnMcp(tx, B, { brandId: null }))
      .then(
        () => undefined,
        (e: unknown) => postgresError(e),
      );
    expect(intoB?.code).toBe("42501");
    expect(await system.authenticateApiKey(theirs.token)).not.toBeNull();
    // Nor does turning its own MCP on or off touch B.
    await conn.tenant.withWorkspace(A, (tx) => turnOnMcp(tx, A, { brandId: null }));
    await conn.tenant.withWorkspace(A, (tx) => turnOffMcp(tx, A));
    expect(await system.authenticateApiKey(theirs.token)).toMatchObject({ mcpEnabled: true });
    await conn.tenant.withWorkspace(B, (tx) => turnOffMcp(tx, B));
  });
});
