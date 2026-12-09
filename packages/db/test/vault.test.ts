// The vault through the app role: each workspace's keys and ciphertexts stay its own.
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { inspect } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  DecryptionError,
  envMasterKeyring,
  postgresError,
  Vault,
  workspaceKeys,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const masterKey = randomBytes(32).toString("base64");
const CTX = "connection:c1:credentials";
const SECRET = '{"refreshToken":"1//0g-not-a-real-token"}';

describe.runIf(adminUrl)("vault", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_vault");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey }));
    for (const [id, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(id, (tx) =>
        tx.insert(workspaces).values({ id, name: slug, slug }),
      );
    }
  });

  afterAll(async () => {
    await conn?.close();
    await admin?.end();
    await db?.drop();
  });

  it("round-trips a credential and hands it back as a Secret", async () => {
    const ciphertext = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, SECRET, CTX));
    expect(ciphertext).toMatch(/^tv1\.1\.[A-Za-z0-9_-]+$/);
    expect(ciphertext).not.toContain("refreshToken");
    const secret = await conn.tenant.withWorkspace(A, (tx) => vault.decrypt(tx, ciphertext, CTX));
    expect(secret.reveal()).toBe(SECRET);
    expect(inspect(secret)).toBe("[redacted]");
  });

  it("stores only a wrapped data key, one per workspace", async () => {
    await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, "x", CTX));
    const { rows } = await admin.query<{
      workspace_id: string;
      version: number;
      wrapped_key: string;
    }>("select workspace_id, version, wrapped_key from workspace_keys order by workspace_id");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspace_id: A, version: 1 });
    expect(Buffer.from(rows[0]?.wrapped_key ?? "", "base64url")).toHaveLength(12 + 32 + 16);
  });

  it("won't open a ciphertext in another workspace or another context", async () => {
    const ciphertext = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, SECRET, CTX));
    await expect(
      conn.tenant.withWorkspace(B, (tx) => vault.decrypt(tx, ciphertext, CTX)),
    ).rejects.toThrow(DecryptionError);
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        vault.decrypt(tx, ciphertext, "connection:c2:credentials"),
      ),
    ).rejects.toThrow(DecryptionError);
    await expect(
      conn.tenant.withWorkspace(A, (tx) => vault.decrypt(tx, "tv1.9.abc", CTX)),
    ).rejects.toThrow(DecryptionError);
  });

  it("keeps each workspace's keys invisible to the others", async () => {
    await conn.tenant.withWorkspace(B, (tx) => vault.encrypt(tx, "y", CTX));
    const seen = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(workspaceKeys));
    expect(seen.map((r) => r.workspaceId)).toEqual([B]);
    const failure = await conn.tenant
      .withWorkspace(B, (tx) =>
        tx
          .insert(workspaceKeys)
          .values({ workspaceId: A, version: 2, masterKeyId: "x", wrappedKey: "x" }),
      )
      .then(() => undefined, postgresError);
    expect(failure?.code).toBe("42501");
  });

  it("does not let the app role change or delete a data key", async () => {
    for (const statement of [
      sql`update workspace_keys set wrapped_key = 'x'`,
      sql`delete from workspace_keys`,
    ]) {
      const failure = await conn.tenant
        .withWorkspace(A, (tx) => tx.execute(statement))
        .then(() => undefined, postgresError);
      expect(failure?.code).toBe("42501");
    }
  });

  it("needs a workspace", async () => {
    const tenant = conn.tenant as unknown as {
      withUser: (id: string, fn: (tx: never) => Promise<unknown>) => Promise<unknown>;
    };
    await expect(
      tenant.withUser(randomUUID(), (tx) => vault.encrypt(tx, "x", CTX)),
    ).rejects.toThrow(/withWorkspace/);
  });

  it("rotates the data key: new values use the new version, old ones still open", async () => {
    const old = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, "old", CTX));
    const version = await conn.tenant.withWorkspace(A, (tx) => vault.rotateDataKey(tx));
    expect(version).toBe(2);
    const fresh = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, "new", CTX));
    expect(fresh.startsWith("tv1.2.")).toBe(true);
    // A new Vault has an empty cache, so this reads and unwraps both versions from the database.
    const cold = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey }));
    const [a, b] = await conn.tenant.withWorkspace(A, (tx) =>
      Promise.all([cold.decrypt(tx, old, CTX), cold.decrypt(tx, fresh, CTX)]),
    );
    expect([a.reveal(), b.reveal()]).toEqual(["old", "new"]);
  });

  it("fails clearly when the master key that wrapped the data key is missing", async () => {
    const ciphertext = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, "x", CTX));
    const lost = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    await expect(
      conn.tenant.withWorkspace(A, (tx) => lost.decrypt(tx, ciphertext, CTX)),
    ).rejects.toThrow(/not configured/);
  });

  it("takes a keyring that's still being made, as a host's may be", async () => {
    const ciphertext = await conn.tenant.withWorkspace(A, (tx) => vault.encrypt(tx, "x", CTX));
    const later = new Vault(Promise.resolve(envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey })));
    const secret = await conn.tenant.withWorkspace(A, (tx) => later.decrypt(tx, ciphertext, CTX));
    expect(secret.reveal()).toBe("x");
  });

  it("fails each use, not its construction, when the keyring can't be made", async () => {
    const down = new Vault(Promise.reject(new Error("key service unreachable")));
    await expect(conn.tenant.withWorkspace(B, (tx) => down.encrypt(tx, "x", CTX))).rejects.toThrow(
      /key service unreachable/,
    );
  });

  it("fingerprints a secret the same way every time, per workspace and context", async () => {
    const key = "pk_not-a-real-key";
    const first = await conn.tenant.withWorkspace(A, (tx) => vault.fingerprint(tx, key, "klaviyo"));
    // A cold vault, after the rotation above: still the first data key, so the same fingerprint.
    const cold = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey }));
    const again = await conn.tenant.withWorkspace(A, (tx) => cold.fingerprint(tx, key, "klaviyo"));
    expect(again).toBe(first);
    expect(first).toMatch(/^fp1\.[A-Za-z0-9_-]{43}$/);
    expect(first).not.toContain(key);
    const other = await conn.tenant.withWorkspace(A, (tx) => vault.fingerprint(tx, key, "shopify"));
    const elsewhere = await conn.tenant.withWorkspace(B, (tx) =>
      vault.fingerprint(tx, key, "klaviyo"),
    );
    expect(new Set([first, other, elsewhere]).size).toBe(3);
  });
});
