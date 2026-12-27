import { Secret } from "@backcast/core";
import { asc, desc, sql } from "drizzle-orm";
import { createHmac, hkdfSync } from "node:crypto";
import { workspaceKeys } from "../schema/keys.ts";
import type { ScopedTx } from "../tenant.ts";
import { DecryptionError, generateKey, open, seal } from "./envelope.ts";
import type { MasterKeyring } from "./master-key.ts";

const PREFIX = "tv1";
const CACHE_LIMIT = 500;
const FINGERPRINT_INFO = "backcast:fingerprint:v1";
const PSEUDONYM_INFO = "backcast:pseudonym:v1";

/**
 * Envelope encryption for credentials (ADR 0001, AGENTS.md): each workspace has its own data key,
 * stored wrapped by the master key. A ciphertext is `tv1.<key version>.<sealed>`, bound to its
 * workspace and to a caller-chosen `context` such as "connection:<id>:credentials", so it only
 * opens where it was written.
 *
 * Works inside a `TenantDatabase.withWorkspace` transaction and takes the workspace from it, so RLS
 * decides which keys are reachable. Decrypted values come back as `Secret`s.
 */
export class Vault {
  readonly #keyring: Promise<MasterKeyring>;
  // Data keys never change once written (the app role can't update them, and re-wrapping onto a
  // new master key keeps the same key), so caching is safe.
  readonly #cache = new Map<string, Buffer>();

  /**
   * `keyring` may be a promise, for a keyring a host makes asynchronously (a KMS client, say). A
   * rejected one fails each use of the vault, not the constructor.
   */
  constructor(keyring: MasterKeyring | Promise<MasterKeyring>) {
    this.#keyring = Promise.resolve(keyring);
    // Reported at first use; without this, a rejection before then would be unhandled.
    this.#keyring.catch(() => undefined);
  }

  async encrypt(tx: ScopedTx, plaintext: string, context: string): Promise<string> {
    const workspaceId = await currentWorkspace(tx);
    const { version, key } =
      (await this.#latest(tx, workspaceId)) ?? (await this.#create(tx, workspaceId, 1));
    const sealed = seal(
      key,
      Buffer.from(plaintext, "utf8"),
      dataAad(workspaceId, version, context),
    );
    return `${PREFIX}.${version}.${sealed}`;
  }

  async decrypt(tx: ScopedTx, ciphertext: string, context: string): Promise<Secret> {
    const workspaceId = await currentWorkspace(tx);
    const [prefix, versionText, sealed, ...rest] = ciphertext.split(".");
    const version = Number(versionText);
    if (prefix !== PREFIX || !Number.isInteger(version) || version < 1 || !sealed || rest.length) {
      throw new DecryptionError();
    }
    const key = await this.#key(tx, workspaceId, version);
    if (!key) throw new DecryptionError();
    const plaintext = open(key, sealed, dataAad(workspaceId, version, context));
    return new Secret(plaintext.toString("utf8"));
  }

  /**
   * A keyed hash of a secret, so a login keyed by an API key or shop token can be recognized when
   * it's added again without storing the key (ADR 0010). Keyed by the workspace's earliest data
   * key, which never changes, so fingerprints survive data key rotation and never match across
   * workspaces. `context` separates kinds of value (a provider, say).
   */
  async fingerprint(tx: ScopedTx, value: string, context: string): Promise<string> {
    const key = await this.#derived(tx, FINGERPRINT_INFO);
    const mac = createHmac("sha256", key).update(`${context}\0${value}`).digest("base64url");
    return `fp1.${mac}`;
  }

  /**
   * The workspace's pseudonymizer for connectors (`ConnectorContext.pseudonymize`, ADR 0034): the
   * lowercase hex HMAC-SHA256 of a value, under a key derived like fingerprints' from the
   * workspace's earliest data key, so it survives data and master key rotation and never matches
   * across workspaces. Only the function leaves the vault, never the key.
   */
  async pseudonymizer(tx: ScopedTx): Promise<(value: string) => string> {
    const key = await this.#derived(tx, PSEUDONYM_INFO);
    return (value) => createHmac("sha256", key).update(value, "utf8").digest("hex");
  }

  /**
   * Starts a new data key version for the workspace. New ciphertexts use it; old ones still open.
   * Re-encrypting stored values onto the new version is the caller's job.
   */
  async rotateDataKey(tx: ScopedTx): Promise<number> {
    const workspaceId = await currentWorkspace(tx);
    const latest = await this.#latest(tx, workspaceId);
    const { version } = await this.#create(tx, workspaceId, (latest?.version ?? 0) + 1);
    return version;
  }

  async #latest(tx: ScopedTx, workspaceId: string) {
    const [row] = await tx
      .select()
      .from(workspaceKeys)
      .where(sql`${workspaceKeys.workspaceId} = ${workspaceId}`)
      .orderBy(desc(workspaceKeys.version))
      .limit(1);
    if (!row) return undefined;
    return { version: row.version, key: await this.#unwrap(workspaceId, row) };
  }

  /**
   * A key for one purpose (`info`), derived from the workspace's earliest data key: it never
   * changes, and goes with the workspace's keys, which shreds every value keyed by it.
   */
  async #derived(tx: ScopedTx, info: string): Promise<Buffer> {
    const workspaceId = await currentWorkspace(tx);
    const dataKey =
      (await this.#earliest(tx, workspaceId)) ?? (await this.#create(tx, workspaceId, 1)).key;
    return Buffer.from(hkdfSync("sha256", dataKey, Buffer.alloc(0), info, 32));
  }

  async #earliest(tx: ScopedTx, workspaceId: string): Promise<Buffer | undefined> {
    const [row] = await tx
      .select()
      .from(workspaceKeys)
      .where(sql`${workspaceKeys.workspaceId} = ${workspaceId}`)
      .orderBy(asc(workspaceKeys.version))
      .limit(1);
    return row ? this.#unwrap(workspaceId, row) : undefined;
  }

  async #key(tx: ScopedTx, workspaceId: string, version: number): Promise<Buffer | undefined> {
    const cached = this.#cache.get(`${workspaceId}:${version}`);
    if (cached) return cached;
    const [row] = await tx
      .select()
      .from(workspaceKeys)
      .where(
        sql`${workspaceKeys.workspaceId} = ${workspaceId} and ${workspaceKeys.version} = ${version}`,
      );
    return row ? this.#unwrap(workspaceId, row) : undefined;
  }

  async #create(tx: ScopedTx, workspaceId: string, version: number) {
    const key = generateKey();
    const { masterKeyId, wrapped } = await (
      await this.#keyring
    ).wrap(key, keyAad(workspaceId, version));
    const inserted = await tx
      .insert(workspaceKeys)
      .values({ workspaceId, version, masterKeyId, wrappedKey: wrapped })
      .onConflictDoNothing()
      .returning({ version: workspaceKeys.version });
    if (inserted.length) {
      this.#remember(workspaceId, version, key);
      return { version, key };
    }
    // Another transaction created this version first; use theirs.
    const theirs = await this.#key(tx, workspaceId, version);
    if (!theirs) throw new Error("data key vanished after a conflicting insert");
    return { version, key: theirs };
  }

  async #unwrap(
    workspaceId: string,
    row: { version: number; masterKeyId: string; wrappedKey: string },
  ): Promise<Buffer> {
    const cached = this.#cache.get(`${workspaceId}:${row.version}`);
    if (cached) return cached;
    const key = await (
      await this.#keyring
    ).unwrap(row.masterKeyId, row.wrappedKey, keyAad(workspaceId, row.version));
    this.#remember(workspaceId, row.version, key);
    return key;
  }

  #remember(workspaceId: string, version: number, key: Buffer): void {
    if (this.#cache.size >= CACHE_LIMIT) {
      const oldest = this.#cache.keys().next().value;
      if (oldest !== undefined) this.#cache.delete(oldest);
    }
    this.#cache.set(`${workspaceId}:${version}`, key);
  }
}

async function currentWorkspace(tx: ScopedTx): Promise<string> {
  const result = await tx.execute<{ id: string | null }>(sql`select app_workspace_id() as id`);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("Vault needs a workspace: call it inside TenantDatabase.withWorkspace");
  return id;
}

/** The additional data a wrapped data key is bound to: its workspace and version. */
export function keyAad(workspaceId: string, version: number): string {
  return `backcast:data-key:v1:${workspaceId}:${version}`;
}

function dataAad(workspaceId: string, version: number, context: string): string {
  return `backcast:secret:v1:${workspaceId}:${version}:${context}`;
}
