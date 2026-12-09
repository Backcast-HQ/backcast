// The credential store: sealed at rest, opened only for its own login and workspace, and read,
// refreshed and saved under one lock per login (ADR 0010).
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  credentialStore,
  CredentialsBusyError,
  DecryptionError,
  envMasterKeyring,
  loginCredentials,
  logins,
  MissingCredentialsError,
  putCredentials,
  saveLogin,
  Vault,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const loginA = randomUUID(); // a login in A
const loginA2 = randomUUID(); // a login in A with no credentials
const loginB = randomUUID(); // a login in B
const TOKEN = "not-a-real-token-" + randomUUID();

describe.runIf(adminUrl)("credential store", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_credentials");
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const [ws, slug, ids] of [
      [A, "alpha", [loginA, loginA2]],
      [B, "bravo", [loginB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of ids) {
          await tx
            .insert(logins)
            .values({ workspaceId: ws, id, provider: "fake", label: slug, identityKey: id });
        }
      });
    }
    await conn.tenant.withWorkspace(A, (tx) =>
      putCredentials(tx, vault, A, loginA, {
        credentials: { accessToken: TOKEN },
        expiresAt: "2026-12-07T12:00:00Z",
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("seals credentials at rest and opens them with their expiry", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ sealed: string }>(
        "select sealed from login_credentials",
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.sealed).not.toContain(TOKEN);
    } finally {
      await admin.end();
    }
    const stored = await credentialStore(conn, vault, A).withLock(loginA, async (s) => s);
    expect(stored).toEqual({
      credentials: { accessToken: TOKEN },
      expiresAt: "2026-12-07T12:00:00.000Z",
    });
  });

  it("saves inside the lock, and the next reader sees what was saved", async () => {
    const store = credentialStore(conn, vault, A);
    await store.withLock(loginA, (_stored, save) =>
      save({ credentials: { accessToken: TOKEN, n: 2 }, expiresAt: null }),
    );
    expect(await store.withLock(loginA, async (s) => s)).toEqual({
      credentials: { accessToken: TOKEN, n: 2 },
      expiresAt: null,
    });
  });

  it("lets one holder at a time read, refresh and save a login", async () => {
    const store = credentialStore(conn, vault, A);
    const events: string[] = [];
    let locked!: () => void;
    const firstHasLock = new Promise<void>((r) => (locked = r));
    const first = store.withLock(loginA, async (stored, save) => {
      events.push(`first read ${JSON.stringify(stored.credentials)}`);
      locked();
      await new Promise((r) => setTimeout(r, 300));
      await save({ credentials: { accessToken: "first" }, expiresAt: null });
      events.push("first saved");
    });
    await firstHasLock;
    const second = store.withLock(loginA, async (stored, save) => {
      events.push(`second read ${JSON.stringify(stored.credentials)}`);
      await save({ credentials: { accessToken: "second" }, expiresAt: null });
    });
    await Promise.all([first, second]);
    // The second waited for the first, and read what it saved.
    expect(events).toEqual([
      `first read ${JSON.stringify({ accessToken: TOKEN, n: 2 })}`,
      "first saved",
      'second read {"accessToken":"first"}',
    ]);
  });

  it("makes a re-added login wait for a refresh in progress, then wins", async () => {
    const store = credentialStore(conn, vault, A);
    const events: string[] = [];
    let locked!: () => void;
    const hasLock = new Promise<void>((r) => (locked = r));
    const refresh = store.withLock(loginA, async (_stored, save) => {
      locked();
      await new Promise((r) => setTimeout(r, 300));
      await save({ credentials: { accessToken: "refreshed" }, expiresAt: null });
      events.push("refresh saved");
    });
    await hasLock;
    const readded = conn.tenant
      .withWorkspace(A, (tx) =>
        saveLogin(tx, vault, A, {
          provider: "fake",
          label: "alpha",
          identityKey: loginA,
          stored: { credentials: { accessToken: "pasted" }, expiresAt: null },
        }),
      )
      .then((id) => events.push(`re-added ${id === loginA}`));
    await Promise.all([refresh, readded]);
    expect(events).toEqual(["refresh saved", "re-added true"]);
    expect((await store.withLock(loginA, async (s) => s)).credentials).toEqual({
      accessToken: "pasted",
    });
  });

  it("gives up with CredentialsBusyError when another holder keeps the lock", async () => {
    let release!: () => void;
    let locked!: () => void;
    const hasLock = new Promise<void>((r) => (locked = r));
    const holder = credentialStore(conn, vault, A).withLock(loginA, async () => {
      locked();
      await new Promise<void>((r) => (release = r));
    });
    await hasLock;
    await expect(
      credentialStore(conn, vault, A, { lockWaitSeconds: 1 }).withLock(loginA, async (s) => s),
    ).rejects.toBeInstanceOf(CredentialsBusyError);
    release();
    await holder;
  });

  it("keeps a save when the holder throws after it, as a bad refresh does", async () => {
    const store = credentialStore(conn, vault, A);
    await expect(
      store.withLock(loginA, async (_stored, save) => {
        await save({ credentials: { accessToken: "rotated" }, expiresAt: null });
        throw new Error("refresh returned credentials that fail the schema");
      }),
    ).rejects.toThrow(/fail the schema/);
    expect((await store.withLock(loginA, async (s) => s)).credentials).toEqual({
      accessToken: "rotated",
    });
  });

  it("refuses a save after the lock is released, and credentials it can't store", async () => {
    const store = credentialStore(conn, vault, A);
    let kept:
      ((next: { credentials: unknown; expiresAt: string | null }) => Promise<void>) | undefined;
    await store.withLock(loginA, async (_stored, save) => {
      kept = save;
    });
    await expect(kept?.({ credentials: { a: 1 }, expiresAt: null })).rejects.toThrow(
      /after the lock/,
    );
    await expect(
      store.withLock(loginA, (_s, save) => save({ credentials: undefined, expiresAt: null })),
    ).rejects.toThrow(/missing/);
    await expect(
      store.withLock(loginA, (_s, save) => save({ credentials: {}, expiresAt: "tomorrow" })),
    ).rejects.toThrow(/credentials for/);
  });

  it("says so when a login has no credentials", async () => {
    await expect(
      credentialStore(conn, vault, A).withLock(loginA2, async (s) => s),
    ).rejects.toBeInstanceOf(MissingCredentialsError);
  });

  it("never opens another workspace's credentials", async () => {
    await expect(
      credentialStore(conn, vault, B).withLock(loginA, async (s) => s),
    ).rejects.toBeInstanceOf(MissingCredentialsError);
  });

  it("never opens one login's ciphertext as another's", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const [row] = await tx.select().from(loginCredentials);
      if (!row) throw new Error("no row");
      await tx
        .insert(loginCredentials)
        .values({ workspaceId: A, loginId: loginA2, sealed: row.sealed });
    });
    await expect(
      credentialStore(conn, vault, A).withLock(loginA2, async (s) => s),
    ).rejects.toBeInstanceOf(DecryptionError);
  });
});
