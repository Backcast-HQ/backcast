// A brand's connections as the app lists them, and their switches: only the brand's own, only
// inside its workspace, with each stream's health and how many working logins reach the account.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  getConnectionSettings,
  getLogin,
  listBrandConnections,
  loginCredentials,
  listWorkspaceConnections,
  logins,
  saveConnection,
  setConnectionConfig,
  setConnectionSwitches,
  syncState,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ids = {
  brandA: randomUUID(),
  brandA2: randomUUID(),
  brandB: randomUUID(),
  shop: randomUUID(),
  ads: randomUUID(),
  adsA2: randomUUID(),
  adsB: randomUUID(),
  loginOk: randomUUID(),
  loginDead: randomUUID(),
};

const connection = (workspaceId: string, brandId: string, id: string, provider: string) => ({
  workspaceId,
  id,
  brandId,
  provider,
  externalAccountId: `acct-${id.slice(0, 8)}`,
  name: `${provider} account`,
  accountTimeZone: "America/New_York",
  accountCurrency: "USD",
});

describe.runIf(adminUrl)("brand connections", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_brand_connections");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, brandIds] of [
      [A, "alpha", [ids.brandA, ids.brandA2]],
      [B, "bravo", [ids.brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of brandIds) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "brand",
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
          connection(A, ids.brandA, ids.shop, "shopify"),
          connection(A, ids.brandA, ids.ads, "google-ads"),
          connection(A, ids.brandA2, ids.adsA2, "google-ads"),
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
          lastError: "access_denied",
          lastErrorAt: new Date("2026-12-01T07:00:00Z"),
        },
      ]);
    });
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.insert(connections).values(connection(B, ids.brandB, ids.adsB, "google-ads")),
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
        listBrandConnections(tx, ids.brandA),
      );
      expect(ads?.logins).toEqual({ linked: 2, ok: 1, ready: 0 });
      await backOff(new Date(Date.now() - 60_000));
      const [again] = await conn.tenant.withWorkspace(A, (tx) =>
        listBrandConnections(tx, ids.brandA),
      );
      expect(again?.logins.ready).toBe(1);
    } finally {
      await backOff(null);
    }
  });

  it("lists the brand's connections with their streams and logins", async () => {
    const found = await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, ids.brandA));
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
        lastError: "access_denied",
        lastErrorAt: "2026-12-01T07:00:00.000Z",
      },
      {
        stream: "campaign_performance_daily",
        status: "ok",
        lastSuccessAt: "2026-12-01T06:00:00.000Z",
        completeThrough: "2026-11-30",
        consecutiveFailures: 0,
        lastError: null,
        lastErrorAt: null,
      },
    ]);
    expect(shop).toMatchObject({ logins: { linked: 0, ok: 0, ready: 0 }, streams: [] });
    expect(ads?.credentialsExpireAt).toBeNull();
  });

  it("says when the soonest working login's credentials expire, never a dead login's", async () => {
    const expire = (loginId: string, at: string | null) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx
          .insert(loginCredentials)
          .values({
            workspaceId: A,
            loginId,
            sealed: "tv1.1.test-only-not-a-secret",
            expiresAt: at === null ? null : new Date(at),
          })
          .onConflictDoUpdate({
            target: [loginCredentials.workspaceId, loginCredentials.loginId],
            set: { expiresAt: at === null ? null : new Date(at) },
          }),
      );
    const read = async () =>
      (await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, ids.brandA))).find(
        (c) => c.id === ids.ads,
      )?.credentialsExpireAt;
    await expire(ids.loginOk, "2027-03-01T00:00:00Z");
    // The dead login expires sooner, but it can't sync anyway.
    await expire(ids.loginDead, "2027-01-01T00:00:00Z");
    expect(await read()).toBe("2027-03-01T00:00:00.000Z");
    await expire(ids.loginOk, null);
    expect(await read()).toBeNull();
    await conn.tenant.withWorkspace(A, (tx) => tx.delete(loginCredentials));
  });

  it("lists every connection in the workspace, across its brands, and only its own", async () => {
    const inA = await conn.tenant.withWorkspace(A, (tx) => listWorkspaceConnections(tx));
    expect(inA.map((c) => c.id).sort()).toEqual([ids.shop, ids.ads, ids.adsA2].sort());
    expect(inA.find((c) => c.id === ids.adsA2)).toMatchObject({
      brandId: ids.brandA2,
      brandName: "brand",
      brandTimeZone: "UTC",
      logins: { linked: 0, ok: 0, ready: 0 },
    });
    const ads = inA.find((c) => c.id === ids.ads);
    expect(ads).toMatchObject({ brandId: ids.brandA, logins: { linked: 2, ok: 1, ready: 1 } });
    expect(ads?.streams.map((s) => s.lastError)).toEqual(["access_denied", null]);
    const inB = await conn.tenant.withWorkspace(B, (tx) => listWorkspaceConnections(tx));
    expect(inB.map((c) => c.id)).toEqual([ids.adsB]);
  });

  it("leaves an archived brand's connections off the workspace's list", async () => {
    const archive = (at: Date | null) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx.update(brands).set({ archivedAt: at }).where(eq(brands.id, ids.brandA2)),
      );
    await archive(new Date());
    try {
      const inA = await conn.tenant.withWorkspace(A, (tx) => listWorkspaceConnections(tx));
      expect(inA.map((c) => c.id)).not.toContain(ids.adsA2);
      expect(inA.map((c) => c.id)).toContain(ids.ads);
    } finally {
      await archive(null);
    }
  });

  it("changes a connection's switches, one at a time", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionSwitches(tx, ids.brandA, ids.shop, { inReports: false })).toBe(
        true,
      );
      expect(await setConnectionSwitches(tx, ids.brandA, ids.shop, { enabled: false })).toBe(true);
    });
    const [, shop] = await conn.tenant.withWorkspace(A, (tx) =>
      listBrandConnections(tx, ids.brandA),
    );
    expect(shop).toMatchObject({ enabled: false, inReports: false });
  });

  it("never reaches another brand's connection", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionSwitches(tx, ids.brandA, ids.adsA2, { enabled: false })).toBe(
        false,
      );
      expect((await listBrandConnections(tx, ids.brandA2))[0]?.enabled).toBe(true);
    });
  });

  it("never reaches another workspace's", async () => {
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await listBrandConnections(tx, ids.brandA)).toEqual([]);
      expect(await setConnectionSwitches(tx, ids.brandA, ids.ads, { enabled: false })).toBe(false);
    });
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await listBrandConnections(tx, ids.brandB)).toEqual([]);
      expect(await setConnectionSwitches(tx, ids.brandB, ids.adsB, { enabled: false })).toBe(false);
    });
    const [adsB] = await conn.tenant.withWorkspace(B, (tx) => listBrandConnections(tx, ids.brandB));
    expect(adsB?.enabled).toBe(true);
  });

  it("reads a connection's settings with its working logins, and changes its config", async () => {
    const read = () =>
      conn.tenant.withWorkspace(A, (tx) => getConnectionSettings(tx, ids.brandA, ids.ads));
    expect(await read()).toMatchObject({
      id: ids.ads,
      provider: "google-ads",
      config: {},
      loginIds: [ids.loginOk],
    });
    const cursor = () =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx
          .select({ cursor: syncState.cursor, completeThrough: syncState.completeThrough })
          .from(syncState)
          .where(eq(syncState.connectionId, ids.ads)),
      );
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(syncState).set({ cursor: "c1" }).where(eq(syncState.connectionId, ids.ads)),
    );
    // The same value again changes nothing: the history isn't read again.
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionConfig(tx, ids.brandA, ids.ads, {})).toBe(true);
    });
    expect((await cursor()).every((s) => s.cursor === "c1")).toBe(true);
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await setConnectionConfig(tx, ids.brandA, ids.ads, { conversionMetricId: "M1" })).toBe(
        true,
      );
    });
    expect((await read())?.config).toEqual({ conversionMetricId: "M1" });
    expect((await cursor()).every((s) => s.cursor === null)).toBe(true);
  });

  it("resets only the streams the connector says a change touched (ADR 0044)", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(syncState).values([
        { workspaceId: A, connectionId: ids.ads, stream: "reads_metric", cursor: "c1" },
        { workspaceId: A, connectionId: ids.ads, stream: "picked_fields", cursor: "p1" },
      ]),
    );
    const cursors = async () =>
      Object.fromEntries(
        (
          await conn.tenant.withWorkspace(A, (tx) =>
            tx
              .select({ stream: syncState.stream, cursor: syncState.cursor })
              .from(syncState)
              .where(eq(syncState.connectionId, ids.ads)),
          )
        ).map((s) => [s.stream, s.cursor]),
      );
    const seen: unknown[] = [];
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionConfig(
        tx,
        ids.brandA,
        ids.ads,
        { picks: [] },
        {
          resetStreams: (before, after) => {
            seen.push(before, after);
            return [];
          },
        },
      ),
    );
    expect(seen[1]).toMatchObject({ picks: [] });
    expect(await cursors()).toMatchObject({ reads_metric: "c1", picked_fields: "p1" });
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionConfig(
        tx,
        ids.brandA,
        ids.ads,
        { conversionMetricId: "M2" },
        { resetStreams: () => ["reads_metric"] },
      ),
    );
    expect(await cursors()).toMatchObject({ reads_metric: null, picked_fields: "p1" });
  });

  it("keeps a connection's picks when its source is connected again, resetting nothing", async () => {
    const sheet = {
      brandId: ids.brandA,
      provider: "sheets",
      externalAccountId: "1Sheet!Picks",
      name: "Plan",
      config: { range: "'Spend'" },
      accountTimeZone: "Europe/London",
      accountCurrency: null,
      resyncOnConfigChange: true,
      keepConfig: ["picks"],
    };
    const id = await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, sheet));
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionConfig(tx, ids.brandA, id, { picks: [{ key: "x" }] }),
    );
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: id,
        stream: "table_daily",
        backfilledFrom: "2025-01-01",
      }),
    );
    const state = () =>
      conn.tenant.withWorkspace(A, async (tx) => {
        const [s] = await tx.select().from(syncState).where(eq(syncState.connectionId, id));
        return s?.backfilledFrom;
      });
    await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, sheet));
    expect(await state()).toBe("2025-01-01");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => getConnectionSettings(tx, ids.brandA, id)))
        ?.config,
    ).toEqual({ range: "'Spend'", picks: [{ key: "x" }] });
    // A remap still resets the streams the connector names.
    await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, {
        ...sheet,
        config: { range: "'Leads'" },
        resetStreams: () => ["table_daily"],
      }),
    );
    expect(await state()).toBeNull();
  });

  it("never reads or changes another brand's or workspace's connection settings", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await getConnectionSettings(tx, ids.brandA, ids.adsA2)).toBeNull();
      expect(await setConnectionConfig(tx, ids.brandA, ids.adsA2, { x: "1" })).toBe(false);
      expect(await getConnectionSettings(tx, ids.brandB, ids.adsB)).toBeNull();
      expect(await setConnectionConfig(tx, ids.brandB, ids.adsB, { x: "1" })).toBe(false);
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await getConnectionSettings(tx, ids.brandA, ids.ads)).toBeNull();
      expect(await setConnectionConfig(tx, ids.brandA, ids.ads, { x: "1" })).toBe(false);
      expect((await getConnectionSettings(tx, ids.brandB, ids.adsB))?.config).toEqual({});
    });
  });

  it("adds a connection, and refreshes it when the same account is added again", async () => {
    const fresh = {
      brandId: ids.brandA,
      provider: "klaviyo",
      externalAccountId: "AbC123",
      name: "Klaviyo account",
      config: { accountId: "AbC123" },
      accountTimeZone: "Europe/London",
      accountCurrency: "GBP",
    };
    const id = await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, fresh));
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionSwitches(tx, ids.brandA, id, { inReports: false }),
    );
    const again = await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, { ...fresh, name: "Renamed", accountTimeZone: "Europe/Dublin" }),
    );
    expect(again).toBe(id);
    // A setting a person chose on it survives the account being connected again.
    await conn.tenant.withWorkspace(A, (tx) =>
      setConnectionConfig(tx, ids.brandA, id, { conversionMetricId: "M9" }),
    );
    const config = async () =>
      (await conn.tenant.withWorkspace(A, (tx) => getConnectionSettings(tx, ids.brandA, id)))
        ?.config;
    await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, { ...fresh, keepConfig: ["conversionMetricId"] }),
    );
    expect(await config()).toEqual({ accountId: "AbC123", conversionMetricId: "M9" });
    // Anything not named to keep is replaced, so a key the platform no longer gives goes.
    await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, fresh));
    expect(await config()).toEqual({ accountId: "AbC123" });
    await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, { ...fresh, name: "Renamed", accountTimeZone: "Europe/Dublin" }),
    );
    const found = await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, ids.brandA));
    // The switch a person set survives; the account's details follow the platform.
    expect(found.find((c) => c.id === id)).toMatchObject({
      name: "Renamed",
      accountTimeZone: "Europe/Dublin",
      inReports: false,
    });
  });

  it("syncs a remapped source again from the start, and leaves an unchanged one alone", async () => {
    const sheet = {
      brandId: ids.brandA,
      provider: "sheets",
      externalAccountId: "1Sheet!Spend",
      name: "Plan",
      config: { range: "'Spend'", measures: ["Spend"] },
      accountTimeZone: "Europe/London",
      accountCurrency: null,
      resyncOnConfigChange: true,
    };
    const id = await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, sheet));
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: id,
        stream: "table_daily",
        backfilledFrom: "2025-01-01",
        completeThrough: "2026-03-01",
      }),
    );
    const state = () =>
      conn.tenant.withWorkspace(A, async (tx) => {
        const [s] = await tx.select().from(syncState).where(eq(syncState.connectionId, id));
        return s?.backfilledFrom;
      });
    await conn.tenant.withWorkspace(A, (tx) => saveConnection(tx, A, { ...sheet, name: "Again" }));
    expect(await state()).toBe("2025-01-01");
    await conn.tenant.withWorkspace(A, (tx) =>
      saveConnection(tx, A, { ...sheet, config: { range: "'Spend'", measures: ["Leads"] } }),
    );
    expect(await state()).toBeNull();
  });

  it("never adds a connection to another workspace or reads its logins", async () => {
    const row = {
      brandId: ids.brandB,
      provider: "klaviyo",
      externalAccountId: "X",
      name: "x",
      config: {},
      accountTimeZone: null,
      accountCurrency: null,
    };
    // Workspace A can't write a row for B, nor a row for B's brand under its own id.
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
