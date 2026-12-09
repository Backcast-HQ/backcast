// A client's connections as the app lists them, and their switches: only the client's own, only
// inside its workspace, with each stream's health and how many working logins reach the account.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  connectionLogins,
  connections,
  getLogin,
  listClientConnections,
  logins,
  saveConnection,
  setConnectionSwitches,
  syncState,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ids = {
  clientA: randomUUID(),
  clientA2: randomUUID(),
  clientB: randomUUID(),
  shop: randomUUID(),
  ads: randomUUID(),
  adsA2: randomUUID(),
  adsB: randomUUID(),
  loginOk: randomUUID(),
  loginDead: randomUUID(),
};

const connection = (workspaceId: string, clientId: string, id: string, provider: string) => ({
  workspaceId,
  id,
  clientId,
  provider,
  externalAccountId: `acct-${id.slice(0, 8)}`,
  name: `${provider} account`,
  accountTimeZone: "America/New_York",
  accountCurrency: "USD",
});

describe.runIf(adminUrl)("client connections", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_client_connections");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, clientIds] of [
      [A, "alpha", [ids.clientA, ids.clientA2]],
      [B, "bravo", [ids.clientB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of clientIds) {
          await tx.insert(clients).values({
            workspaceId: ws,
            id,
            name: "client",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx
        .insert(connections)
        .values([
          connection(A, ids.clientA, ids.shop, "shopify"),
          connection(A, ids.clientA, ids.ads, "google-ads"),
          connection(A, ids.clientA2, ids.adsA2, "google-ads"),
        ]);
      await tx.insert(logins).values([
        { workspaceId: A, id: ids.loginOk, provider: "google-ads", label: "G", identityKey: "1" },
        {
          workspaceId: A,
          id: ids.loginDead,
          provider: "google-ads",
          label: "G2",
          identityKey: "2",
          status: "reauth_required",
        },
      ]);
      await tx.insert(connectionLogins).values([
        {
          workspaceId: A,
          connectionId: ids.ads,
          loginId: ids.loginOk,
          provider: "google-ads",
          priority: 0,
        },
        {
          workspaceId: A,
          connectionId: ids.ads,
          loginId: ids.loginDead,
          provider: "google-ads",
          priority: 1,
        },
      ]);
      await tx.insert(syncState).values([
        {
          workspaceId: A,
          connectionId: ids.ads,
          stream: "campaign_performance_daily",
          status: "ok",
          lastSuccessAt: new Date("2026-12-01T06:00:00Z"),
          completeThrough: "2026-11-30",
        },
        {
          workspaceId: A,
          connectionId: ids.ads,
          stream: "ad_group_performance_daily",
          status: "failing",
          consecutiveFailures: 3,
        },
      ]);
    });
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.insert(connections).values(connection(B, ids.clientB, ids.adsB, "google-ads")),
    );
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("doesn't count a working login that's backing off as ready", async () => {
    const backOff = (notBefore: Date | null) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx
          .update(connectionLogins)
          .set({ notBefore })
          .where(eq(connectionLogins.loginId, ids.loginOk)),
      );
    await backOff(new Date(Date.now() + 3_600_000));
    try {
      const [ads] = await conn.tenant.withWorkspace(A, (tx) =>
        listClientConnections(tx, ids.clientA),
      );
      expect(ads?.logins).toEqual({ linked: 2, ok: 1, ready: 0 });
      await backOff(new Date(Date.now() - 60_000));
      const [again] = await conn.tenant.withWorkspace(A, (tx) =>
        listClientConnections(tx, ids.clientA),
      );
      expect(again?.logins.ready).toBe(1);
    } finally {
      await backOff(null);
    }
  });

  it("lists the client's connections with their streams and logins", async () => {
    const found = await conn.tenant.withWorkspace(A, (tx) =>
      listClientConnections(tx, ids.clientA),
    );
    expect(found.map((c) => c.provider)).toEqual(["google-ads", "shopify"]);
    const [ads, shop] = found;
    expect(ads).toMatchObject({
      id: ids.ads,
      accountTimeZone: "America/New_York",
      accountCurrency: "USD",
      enabled: true,
      inReports: true,
      logins: { linked: 2, ok: 1, ready: 1 },
    });
    expect(ads?.streams).toEqual([
      {
        stream: "ad_group_performance_daily",
        status: "failing",
        lastSuccessAt: null,
        completeThrough: null,
        consecutiveFailures: 3,
      },
      {
        stream: "campaign_performance_daily",
        status: "ok",
        lastSuccessAt: "2026-12-01T06:00:00.000Z",
        completeThrough: "2026-11-30",
        consecutiveFailures: 0,
      },
    ]);
    expect(shop).toMatchObject({ logins: { linked: 0, ok: 0, ready: 0 }, streams: [] });
  });

  it("changes a connection's switches, one at a time", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionSwitches(tx, ids.clientA, ids.shop, { inReports: false })).toBe(
        true,
      );
      expect(await setConnectionSwitches(tx, ids.clientA, ids.shop, { enabled: false })).toBe(true);
    });
    const [, shop] = await conn.tenant.withWorkspace(A, (tx) =>
      listClientConnections(tx, ids.clientA),
    );
    expect(shop).toMatchObject({ enabled: false, inReports: false });
  });

  it("never reaches another client's connection", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionSwitches(tx, ids.clientA, ids.adsA2, { enabled: false })).toBe(
        false,
      );
      expect((await listClientConnections(tx, ids.clientA2))[0]?.enabled).toBe(true);
    });
  });

  it("never reaches another workspace's", async () => {
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await listClientConnections(tx, ids.clientA)).toEqual([]);
      expect(await setConnectionSwitches(tx, ids.clientA, ids.ads, { enabled: false })).toBe(false);
    });
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await listClientConnections(tx, ids.clientB)).toEqual([]);
      expect(await setConnectionSwitches(tx, ids.clientB, ids.adsB, { enabled: false })).toBe(
        false,
      );
    });
    const [adsB] = await conn.tenant.withWorkspace(B, (tx) =>
      listClientConnections(tx, ids.clientB),
    );
    expect(adsB?.enabled).toBe(true);
  });

  it("adds a connection, and refreshes it when the same account is added again", async () => {
    const fresh = {
      clientId: ids.clientA,
      provider: "klaviyo",
      externalAccountId: "AbC123",
      name: "Klaviyo account",
      config: { accountId: "AbC123" },
      accountTimeZone: "Europe/London",
      accountCurrency: "GBP",
    };
    const id = await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, fresh));
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionSwitches(tx, ids.clientA, id, { inReports: false }),
    );
    const again = await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, { ...fresh, name: "Renamed", accountTimeZone: "Europe/Dublin" }),
    );
    expect(again).toBe(id);
    const found = await conn.tenant.withWorkspace(A, (tx) =>
      listClientConnections(tx, ids.clientA),
    );
    // The switch a person set survives; the account's details follow the platform.
    expect(found.find((c) => c.id === id)).toMatchObject({
      name: "Renamed",
      accountTimeZone: "Europe/Dublin",
      inReports: false,
    });
  });

  it("never adds a connection to another workspace or reads its logins", async () => {
    const row = {
      clientId: ids.clientB,
      provider: "klaviyo",
      externalAccountId: "X",
      name: "x",
      config: {},
      accountTimeZone: null,
      accountCurrency: null,
    };
    // Workspace A can't write a row for B, nor a row for B's client under its own id.
    await expect(
      conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, B, row)),
    ).rejects.toThrow();
    await expect(
      conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, row)),
    ).rejects.toThrow();
    expect(await conn.tenant.withWorkspace(B, (tx) => getLogin(tx, ids.loginOk))).toBeNull();
    expect(await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, ids.loginOk))).toMatchObject({
      provider: "google-ads",
      status: "ok",
    });
  });
});
