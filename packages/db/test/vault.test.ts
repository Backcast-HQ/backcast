// The vault through the app role: each workspace's keys and ciphertexts stay its own.
import { createHmac, hkdfSync, randomBytes, randomUUID } from "node:crypto";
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

  it("pseudonymizes the same way every time in a workspace, and unlinkably across them", async () => {
    const id = "gid://shopify/Customer/6543210987654";
    const inA = await conn.tenant.withWorkspace(A, (tx) => vault.pseudonymizer(tx));
    const first = inA(id);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(inA(id)).toBe(first);
    expect(inA(`${id}1`)).not.toBe(first);
    // After a data key rotation, in a cold vault: still the earliest data key, so the same value.
    await conn.tenant.withWorkspace(A, (tx) => vault.rotateDataKey(tx));
    const cold = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey }));
    const again = await conn.tenant.withWorkspace(A, (tx) => cold.pseudonymizer(tx));
    expect(again(id)).toBe(first);
    // The same customer id in another workspace gets a key with nothing in common.
    const inB = await conn.tenant.withWorkspace(B, (tx) => vault.pseudonymizer(tx));
    expect(inB(id)).not.toBe(first);
    // Only a function leaves the vault: no key on it, in its source or in how it prints.
    expect(Object.keys(inA)).toEqual([]);
    expect(inA.toString()).not.toMatch(/[A-Za-z0-9+/]{40,}/);
    expect(inspect(inA)).not.toMatch(/[0-9a-f]{40,}|[A-Za-z0-9+/]{40,}/);
  });

  it("keys pseudonyms and fingerprints from the same earliest data key, so they can't drift", async () => {
    // The workspace's version 1 data key, unwrapped by hand from its row.
    const row = await admin.query<{ master_key_id: string; wrapped_key: string }>(
      "select master_key_id, wrapped_key from workspace_keys where workspace_id = $1 and version = 1",
      [A],
    );
    const keyring = envMasterKeyring({ BACKCAST_MASTER_KEY: masterKey });
    const [stored] = row.rows;
    if (!stored) throw new Error("no version 1 data key");
    const dataKey = await keyring.unwrap(
      stored.master_key_id,
      stored.wrapped_key,
      `backcast:data-key:v1:${A}:1`,
    );
    const derive = (info: string) =>
      Buffer.from(hkdfSync("sha256", dataKey, Buffer.alloc(0), info, 32));
    const value = "gid://shopify/Customer/1";
    const pseudonymize = await conn.tenant.withWorkspace(A, (tx) => vault.pseudonymizer(tx));
    expect(pseudonymize(value)).toBe(
      createHmac("sha256", derive("backcast:pseudonym:v1")).update(value).digest("hex"),
    );
    const fingerprint = await conn.tenant.withWorkspace(A, (tx) =>
      vault.fingerprint(tx, value, "shopify"),
    );
    expect(fingerprint).toBe(
      `fp1.${createHmac("sha256", derive("backcast:fingerprint:v1")).update(`shopify\0${value}`).digest("base64url")}`,
    );
  });
});
