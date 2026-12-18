// The login helpers the worker and UI use (ADR 0010): adding a login updates the one with the same
// identity, links go to the back of the line, and failures land on the login or the link.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  credentialStore,
  envMasterKeyring,
  getLogin,
  linkedLogins,
  linkLogin,
  listLogins,
  markLoginReauth,
  recordLinkFailure,
  recordLinkOk,
  saveLogin,
  Vault,
  workspaces,
  type Connection,
  type NewLogin,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conn1 = randomUUID();
const meta = randomUUID();
const connB = randomUUID();

const google = (identityKey: string, token: string): NewLogin => ({
  provider: "google-ads",
  label: `Google ${identityKey}`,
  identityKey,
  stored: { credentials: { refreshToken: token }, expiresAt: null },
});

describe.runIf(adminUrl)("login helpers", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const inA = <T>(fn: Parameters<typeof conn.tenant.withWorkspace<T>>[1]) =>
    conn.tenant.withWorkspace(A, fn);
  const order = async () => (await inA((tx) => linkedLogins(tx, A, conn1))).map((l) => l.loginId);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_login_links");
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const [ws, ids] of [
      [A, [conn1, meta]],
      [B, [connB]],
    ] as const) {
      const brandId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const id of ids) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId,
            provider: id === meta ? "meta-ads" : "google-ads",
            externalAccountId: id,
            name: "c",
          });
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("adds a login once per identity, and reconnecting revives it with new credentials", async () => {
    const first = await inA((tx) => saveLogin(tx, vault, A, google("user-1", "old")));
    await inA((tx) => markLoginReauth(tx, A, first));
    const again = await inA((tx) => saveLogin(tx, vault, A, google("user-1", "new")));
    expect(again).toBe(first);
    await inA((tx) => linkLogin(tx, A, conn1, first));
    expect(await inA((tx) => linkedLogins(tx, A, conn1))).toEqual([
      { loginId: first, status: "ok", failures: 0, notBefore: null, lastError: null },
    ]);
    const stored = await credentialStore(conn, vault, A).withLock(first, async (s) => s);
    expect(stored.credentials).toEqual({ refreshToken: "new" });
  });

  it("records the scopes a sign-in granted, and signing in again or pasting replaces them", async () => {
    const scopes = async (id: string) => (await inA((tx) => getLogin(tx, id)))?.grantedScopes;
    const signedIn = await inA((tx) =>
      saveLogin(tx, vault, A, {
        ...google("user-scopes", "t1"),
        grantedScopes: ["openid", "https://www.googleapis.com/auth/adwords", "openid"],
      }),
    );
    expect(await scopes(signedIn)).toEqual(["https://www.googleapis.com/auth/adwords", "openid"]);
    const again = await inA((tx) =>
      saveLogin(tx, vault, A, { ...google("user-scopes", "t2"), grantedScopes: ["openid"] }),
    );
    expect(again).toBe(signedIn);
    expect(await scopes(signedIn)).toEqual(["openid"]);
    // A paste says nothing of scopes: what an earlier sign-in granted no longer describes it.
    await inA((tx) => saveLogin(tx, vault, A, google("user-scopes", "t3")));
    expect(await scopes(signedIn)).toBeNull();
    expect(
      (await inA((tx) => listLogins(tx, "google-ads"))).find((l) => l.id === signedIn)
        ?.grantedScopes,
    ).toBeNull();
  });

  it("puts each new link last, and linking twice changes nothing", async () => {
    const [first] = await order();
    const second = await inA((tx) => saveLogin(tx, vault, A, google("user-2", "t")));
    const third = await inA((tx) => saveLogin(tx, vault, A, google("user-3", "t")));
    expect(await inA((tx) => linkLogin(tx, A, conn1, second))).toBe(true);
    expect(await inA((tx) => linkLogin(tx, A, conn1, third))).toBe(true);
    expect(await inA((tx) => linkLogin(tx, A, conn1, second))).toBe(false);
    expect(await order()).toEqual([first, second, third]);
  });

  it("links nothing across providers or workspaces", async () => {
    const [first] = await order();
    expect(await inA((tx) => linkLogin(tx, A, meta, first as string))).toBe(false);
    expect(await inA((tx) => linkLogin(tx, A, connB, first as string))).toBe(false);
    const inB = await conn.tenant.withWorkspace(B, (tx) =>
      linkLogin(tx, B, connB, first as string),
    );
    expect(inB).toBe(false);
  });

  it("backs a link off and clears it again, without touching the login's other links", async () => {
    const [first, second] = await order();
    const until = new Date("2026-12-08T00:00:00Z");
    for (let i = 0; i < 2; i++) {
      await inA((tx) =>
        recordLinkFailure(tx, A, conn1, second as string, {
          errorClass: "AccessDeniedError",
          notBefore: (failures) => new Date(until.getTime() + failures),
          countsAsFailure: true,
        }),
      );
    }
    // A spent login quota waits without counting as a failure.
    await inA((tx) =>
      recordLinkFailure(tx, A, conn1, second as string, {
        errorClass: "QuotaExhaustedError",
        notBefore: () => until,
        countsAsFailure: false,
      }),
    );
    const links = await inA((tx) => linkedLogins(tx, A, conn1));
    expect(links.find((l) => l.loginId === second)).toMatchObject({
      failures: 2,
      notBefore: until.toISOString(),
    });
    expect(links.find((l) => l.loginId === first)).toMatchObject({ failures: 0, notBefore: null });
    await inA((tx) => recordLinkOk(tx, A, conn1, second as string, new Date()));
    expect((await inA((tx) => linkedLogins(tx, A, conn1)))[1]).toMatchObject({
      failures: 0,
      notBefore: null,
    });
    // The backoff gets the count from the row: after the reset, this is the first failure again.
    await inA((tx) =>
      recordLinkFailure(tx, A, conn1, second as string, {
        errorClass: "AccessDeniedError",
        notBefore: (failures) => new Date(until.getTime() + failures),
        countsAsFailure: true,
      }),
    );
    expect((await inA((tx) => linkedLogins(tx, A, conn1)))[1]).toMatchObject({
      failures: 1,
      notBefore: new Date(until.getTime() + 1).toISOString(),
    });
  });

  it("queues two links made at once instead of clashing on priority", async () => {
    const extra = await Promise.all(
      ["user-4", "user-5"].map((k) => inA((tx) => saveLogin(tx, vault, A, google(k, "t")))),
    );
    const made = await Promise.all(extra.map((id) => inA((tx) => linkLogin(tx, A, conn1, id))));
    expect(made).toEqual([true, true]);
    expect((await order()).slice(-2).sort()).toEqual([...extra].sort());
  });

  it("reads and changes nothing of another workspace's logins and links", async () => {
    const before = await inA((tx) => linkedLogins(tx, A, conn1));
    const [first] = before;
    const loginId = first?.loginId as string;
    await conn.tenant.withWorkspace(B, async (tx) => {
      // B asks with its own workspace id, and with A's: RLS shows it nothing either way.
      for (const ws of [B, A]) {
        expect(await linkedLogins(tx, ws, conn1)).toEqual([]);
        await markLoginReauth(tx, ws, loginId);
        await recordLinkFailure(tx, ws, conn1, loginId, {
          errorClass: "AccessDeniedError",
          notBefore: () => new Date("2030-01-01T00:00:00Z"),
          countsAsFailure: true,
        });
        await recordLinkOk(tx, ws, conn1, loginId, new Date("2030-01-01T00:00:00Z"));
      }
    });
    expect(await inA((tx) => linkedLogins(tx, A, conn1))).toEqual(before);
    const [row] = await inA((tx) =>
      tx.select({ lastOkAt: connectionLogins.lastOkAt }).from(connectionLogins).limit(1),
    );
    expect(row?.lastOkAt?.getFullYear()).not.toBe(2030);
  });
});
