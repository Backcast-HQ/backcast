// Re-wrapping data keys onto the current master key after a rotation (ADR 0006), as the system
// role: afterwards the old master key can come off BACKCAST_MASTER_KEY_PREVIOUS.
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  envMasterKeyring,
  rewrapWorkspaceKeys,
  systemDatabase,
  Vault,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const run = promisify(execFile);
const CLI = fileURLToPath(new URL("../src/rewrap-cli.ts", import.meta.url));

const A = randomUUID();
const B = randomUUID();
const C = randomUUID();
const D = randomUUID();
const OLD = randomBytes(32).toString("base64");
const NEW = randomBytes(32).toString("base64");
const RETIRED = randomBytes(32).toString("base64");
const CTX = "connection:c1:credentials";

const oldId = envMasterKeyring({ BACKCAST_MASTER_KEY: OLD }).currentId;
const newId = envMasterKeyring({ BACKCAST_MASTER_KEY: NEW }).currentId;
const retiredId = envMasterKeyring({ BACKCAST_MASTER_KEY: RETIRED }).currentId;

describe.runIf(adminUrl)("rewrap-keys", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  let system: pg.Client;
  let systemDb: SystemDatabase;
  const ciphertexts = new Map<string, string>();
  let fingerprintA = "";
  let pseudonymA = "";

  const rows = async () =>
    (
      await admin.query<{
        workspace_id: string;
        version: number;
        master_key_id: string;
        wrapped_key: string;
      }>("select workspace_id, version, master_key_id, wrapped_key from workspace_keys")
    ).rows;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_rewrap");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = new pg.Client({ connectionString: db.systemUrl });
    await system.connect();
    systemDb = systemDatabase(db.systemUrl);
    conn = connect(db.appUrl, { max: 4 });
    for (const [id, slug] of [
      [A, "alpha"],
      [B, "bravo"],
      [C, "charlie"],
      [D, "delta"],
    ] as const) {
      await conn.tenant.withWorkspace(id, (tx) =>
        tx.insert(workspaces).values({ id, name: slug, slug }),
      );
    }
    // A (two data key versions) and B start under the old master key, C under one since retired.
    const before = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: OLD }));
    ciphertexts.set(
      `${A}:1`,
      await conn.tenant.withWorkspace(A, (tx) => before.encrypt(tx, "a-one", CTX)),
    );
    fingerprintA = await conn.tenant.withWorkspace(A, (tx) => before.fingerprint(tx, "v", "p"));
    pseudonymA = (await conn.tenant.withWorkspace(A, (tx) => before.pseudonymizer(tx)))("v");
    await conn.tenant.withWorkspace(A, (tx) => before.rotateDataKey(tx));
    ciphertexts.set(
      `${A}:2`,
      await conn.tenant.withWorkspace(A, (tx) => before.encrypt(tx, "a-two", CTX)),
    );
    ciphertexts.set(B, await conn.tenant.withWorkspace(B, (tx) => before.encrypt(tx, "b", CTX)));
    const retired = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: RETIRED }));
    ciphertexts.set(C, await conn.tenant.withWorkspace(C, (tx) => retired.encrypt(tx, "c", CTX)));
    // D's key is made after the rotation, so it's already on the new master key.
    const after = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: NEW, BACKCAST_MASTER_KEY_PREVIOUS: OLD }),
    );
    ciphertexts.set(D, await conn.tenant.withWorkspace(D, (tx) => after.encrypt(tx, "d", CTX)));
  });

  afterAll(async () => {
    await conn?.close();
    await systemDb?.close();
    await system?.end();
    await admin?.end();
    await db?.drop();
  });

  it("the worker's start check counts data keys by the earlier master key that wraps them", async () => {
    const off = await systemDb.dataKeysOffMasterKey(newId);
    expect(off).toEqual(
      expect.arrayContaining([
        { masterKeyId: oldId, count: 3 },
        { masterKeyId: retiredId, count: 1 },
      ]),
    );
    expect(off).toHaveLength(2);
  });

  it("re-wraps keys under configured old master keys, skips and names a missing one", async () => {
    const before = await rows();
    const keyring = envMasterKeyring({
      BACKCAST_MASTER_KEY: NEW,
      BACKCAST_MASTER_KEY_PREVIOUS: OLD,
    });
    const result = await rewrapWorkspaceKeys(system, keyring, { batchSize: 2 });
    expect(result).toEqual({
      rewrapped: 3,
      current: 4,
      failed: [{ masterKeyId: retiredId, count: 1, reason: "not_configured" }],
    });

    const after = await rows();
    const find = (list: typeof after, ws: string, version = 1) =>
      list.find((r) => r.workspace_id === ws && r.version === version);
    for (const [ws, version] of [
      [A, 1],
      [A, 2],
      [B, 1],
    ] as const) {
      expect(find(after, ws, version)?.master_key_id).toBe(newId);
      expect(find(after, ws, version)?.wrapped_key).not.toBe(
        find(before, ws, version)?.wrapped_key,
      );
    }
    // Already current, or not openable: left exactly as they were.
    expect(find(after, D)).toEqual(find(before, D));
    expect(find(after, C)).toEqual(find(before, C));
  });

  it("leaves everything readable with only the new master key, same fingerprints", async () => {
    const only = new Vault(envMasterKeyring({ BACKCAST_MASTER_KEY: NEW }));
    const open = (ws: string, ct: string) =>
      conn.tenant.withWorkspace(ws, async (tx) => (await only.decrypt(tx, ct, CTX)).reveal());
    expect(await open(A, ciphertexts.get(`${A}:1`) ?? "")).toBe("a-one");
    expect(await open(A, ciphertexts.get(`${A}:2`) ?? "")).toBe("a-two");
    expect(await open(B, ciphertexts.get(B) ?? "")).toBe("b");
    expect(await open(D, ciphertexts.get(D) ?? "")).toBe("d");
    expect(await conn.tenant.withWorkspace(A, (tx) => only.fingerprint(tx, "v", "p"))).toBe(
      fingerprintA,
    );
    expect((await conn.tenant.withWorkspace(A, (tx) => only.pseudonymizer(tx)))("v")).toBe(
      pseudonymA,
    );
    // C still needs the retired key, which says so by id.
    await expect(open(C, ciphertexts.get(C) ?? "")).rejects.toThrow(retiredId);
  });

  it("is idempotent: a second run changes nothing", async () => {
    const before = await rows();
    const keyring = envMasterKeyring({
      BACKCAST_MASTER_KEY: NEW,
      BACKCAST_MASTER_KEY_PREVIOUS: OLD,
    });
    const result = await rewrapWorkspaceKeys(system, keyring);
    expect(result.rewrapped).toBe(0);
    expect(result.current).toBe(4);
    expect(await rows()).toEqual(before);
  });

  it("the command prints counts and the missing key's id, never key material", async () => {
    const env = {
      PATH: process.env.PATH ?? "",
      DATABASE_SYSTEM_URL: db.systemUrl,
      BACKCAST_MASTER_KEY: NEW,
      BACKCAST_MASTER_KEY_PREVIOUS: OLD,
    };
    const failing = await run(process.execPath, ["--import", "tsx", CLI], { env }).then(
      () => {
        throw new Error("expected a non-zero exit");
      },
      (error: { code: number; stdout: string; stderr: string }) => error,
    );
    expect(failing.code).toBe(1);
    expect(failing.stdout).toContain("re-wrapped: 0");
    expect(failing.stderr).toContain(`master key ${retiredId}, which is not configured`);

    // With the retired key back, the last data key moves too.
    const { stdout, stderr } = await run(process.execPath, ["--import", "tsx", CLI], {
      env: { ...env, BACKCAST_MASTER_KEY_PREVIOUS: `${OLD},${RETIRED}` },
    });
    expect(stdout).toContain("re-wrapped: 1");
    expect(stdout).toContain("on the current master key: 5");
    expect(stdout).toContain("done");
    const wrapped = (await rows()).map((r) => r.wrapped_key);
    for (const text of [stdout, stderr, failing.stdout, failing.stderr]) {
      for (const secret of [OLD, NEW, RETIRED, ...wrapped]) expect(text).not.toContain(secret);
    }
    expect(await systemDb.dataKeysOffMasterKey(newId)).toEqual([]);
  }, 60_000);

  it("refuses arguments it doesn't know", async () => {
    const error = await run(process.execPath, ["--import", "tsx", CLI, "--force"], {
      env: { PATH: process.env.PATH ?? "" },
    }).then(
      () => null,
      (e: { code: number; stderr: string }) => e,
    );
    expect(error?.code).toBe(64);
    expect(error?.stderr).toContain("Usage: backcast rewrap-keys");
  }, 60_000);
});
