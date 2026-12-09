// Shopify's shop/redact: what the app got from a store goes, in each workspace, and nothing else
// does: not other stores, not connections another app's token made, not other workspaces.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  envMasterKeyring,
  loginCredentials,
  logins,
  putCredentials,
  eraseShopifyLogins,
  judgeShopifyLogins,
  shopifyLoginsFor,
  systemDatabase,
  Vault,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const SHOP = "gone-store.myshopify.com";
const OTHER = "staying-store.myshopify.com";
const APP = "our-app-client-id";
const LIVE = "token-shopify-still-honours";

describe.runIf(adminUrl)("redacting a Shopify store", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const ids = {
    shopA: randomUUID(), // SHOP, through our app
    customA: randomUUID(), // SHOP again, through the store's own custom app, and our app too
    otherA: randomUUID(), // OTHER, through our app
    metaA: randomUUID(), // a Meta account whose id happens to be SHOP
    shopB: randomUUID(),
    loginA: randomUUID(), // our app, SHOP
    customLoginA: randomUUID(), // a pasted custom-app token for SHOP
    otherLoginA: randomUUID(), // our app, OTHER
    oldAppA: randomUUID(), // SHOP, granted to another app: kept and reported
    liveA: randomUUID(), // our app, SHOP, but Shopify still honours its token: kept and reported
    pendingA: randomUUID(), // our app, SHOP, signed in but never connected
    legacyA: randomUUID(), // SHOP, signed in before apps were recorded: ours once Shopify refuses it
    legacyConnA: randomUUID(), // the connection only it serves
    orphanA: randomUUID(), // a connection to SHOP with no login: kept and reported
    brokenA: randomUUID(), // credentials that won't open, serving a connection to SHOP
    brokenConnA: randomUUID(),
    loginB: randomUUID(),
  };
  const creds = (shop: string, clientId?: string, accessToken = "shpat_test") => ({
    credentials: { shop, accessToken, ...(clientId ? { clientId } : {}) },
    expiresAt: null,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_shop_redact");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const ws of [A, B]) {
      const brandId = randomUUID();
      const brand2 = randomUUID(); // a second brand, for the custom app's connection
      const brand3 = randomUUID(); // and a third, for one with no login
      const brand4 = randomUUID(); // and a fourth, for one only the broken login serves
      const brand5 = randomUUID(); // and a fifth, for one only the unmarked login serves
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "ws", slug: `ws-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand5,
          name: "brand 5",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand4,
          name: "brand 4",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand3,
          name: "brand 3",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand2,
          name: "brand 2",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        const connection = (
          id: string,
          externalAccountId: string,
          provider = "shopify",
          brand = brandId,
        ) => ({
          workspaceId: ws,
          id,
          brandId: brand,
          provider,
          externalAccountId,
          name: externalAccountId,
        });
        const login = (id: string) => ({
          workspaceId: ws,
          id,
          provider: "shopify",
          label: "Shopify",
          identityKey: id,
        });
        const link = (connectionId: string, loginId: string) => ({
          workspaceId: ws,
          connectionId,
          loginId,
          provider: "shopify",
          priority: 0,
        });
        if (ws === A) {
          await tx
            .insert(connections)
            .values([
              connection(ids.shopA, SHOP),
              connection(ids.customA, SHOP, "shopify", brand2),
              connection(ids.orphanA, SHOP, "shopify", brand3),
              connection(ids.brokenConnA, SHOP, "shopify", brand4),
              connection(ids.legacyConnA, SHOP, "shopify", brand5),
              connection(ids.otherA, OTHER),
              connection(ids.metaA, SHOP, "meta-ads"),
            ]);
          await tx
            .insert(logins)
            .values(
              [
                ids.loginA,
                ids.customLoginA,
                ids.otherLoginA,
                ids.pendingA,
                ids.legacyA,
                ids.oldAppA,
                ids.liveA,
                ids.brokenA,
              ].map(login),
            );
          await putCredentials(tx, vault, ws, ids.loginA, creds(SHOP, APP));
          await putCredentials(tx, vault, ws, ids.customLoginA, creds(SHOP, "pasted"));
          await putCredentials(tx, vault, ws, ids.legacyA, creds(SHOP));
          await putCredentials(tx, vault, ws, ids.oldAppA, creds(SHOP, "our-old-app-id"));
          await putCredentials(tx, vault, ws, ids.liveA, creds(SHOP, APP, LIVE));
          await putCredentials(tx, vault, ws, ids.otherLoginA, creds(OTHER, APP));
          await putCredentials(tx, vault, ws, ids.pendingA, creds(SHOP, APP));
          await tx.insert(loginCredentials).values({
            workspaceId: ws,
            loginId: ids.brokenA,
            sealed: "tv1.1.bm90LXJlYWw",
          });
          await tx
            .insert(connectionLogins)
            .values([
              link(ids.shopA, ids.loginA),
              link(ids.customA, ids.customLoginA),
              { ...link(ids.customA, ids.loginA), priority: 1 },
              link(ids.otherA, ids.otherLoginA),
              link(ids.brokenConnA, ids.brokenA),
              link(ids.legacyConnA, ids.legacyA),
            ]);
        } else {
          await tx.insert(connections).values(connection(ids.shopB, SHOP));
          await tx.insert(logins).values(login(ids.loginB));
          await putCredentials(tx, vault, ws, ids.loginB, creds(SHOP, APP));
          await tx.insert(connectionLogins).values(link(ids.shopB, ids.loginB));
        }
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  // Every login below is made at setup, before this.
  let uninstalledBy = new Date(Date.now() + 3_600_000);
  // The three steps, as the webhook runs them: Shopify is asked between transactions.
  const redact = async (ws: string, shop = SHOP) => {
    const found = await conn.tenant.withWorkspace(ws, (tx) => shopifyLoginsFor(tx, vault, shop));
    const judged = await judgeShopifyLogins(found, {
      clientId: APP,
      uninstalledBy,
      grant: async (c) =>
        (c as { accessToken?: string }).accessToken === LIVE ? "live" : "revoked",
    });
    const erased = await conn.tenant.withWorkspace(ws, (tx) =>
      eraseShopifyLogins(tx, shop, judged.ours),
    );
    return { ...erased, unreadable: judged.unreadable, unclear: judged.unclear };
  };

  it("lists every workspace for the system role", async () => {
    const system = systemDatabase(db.systemUrl);
    try {
      expect((await system.workspaceIds()).sort()).toEqual([A, B].sort());
    } finally {
      await system.close();
    }
  });

  it("refuses anything but a myshopify.com domain", async () => {
    await expect(redact(A, "evil.example.com")).rejects.toThrow("myshopify.com");
  });

  it("reports a login with no credentials at all when it serves the store", async () => {
    const bare = randomUUID();
    const brand = randomUUID();
    const conn6 = randomUUID();
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(brands).values({
        workspaceId: B,
        id: brand,
        name: "bare brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(logins).values({
        workspaceId: B,
        id: bare,
        provider: "shopify",
        label: "Shopify",
        identityKey: bare,
      });
      await tx.insert(connections).values({
        workspaceId: B,
        id: conn6,
        brandId: brand,
        provider: "shopify",
        externalAccountId: SHOP,
        name: SHOP,
      });
      await tx.insert(connectionLogins).values({
        workspaceId: B,
        connectionId: conn6,
        loginId: bare,
        provider: "shopify",
        priority: 0,
      });
    });
    const found = await conn.tenant.withWorkspace(B, (tx) => shopifyLoginsFor(tx, vault, SHOP));
    expect(found.find((l) => l.id === bare)?.credentials).toBeNull();
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.delete(connections).where(eq(connections.id, conn6));
      await tx.delete(logins).where(eq(logins.id, bare));
      await tx.delete(brands).where(eq(brands.id, brand));
    });
  });

  it("reports a login that won't open only for the store it serves", async () => {
    // The broken login serves a connection to SHOP, not OTHER.
    const found = await conn.tenant.withWorkspace(A, (tx) => shopifyLoginsFor(tx, vault, OTHER));
    expect(found.some((l) => l.credentials === null)).toBe(false);
  });

  it("leaves a login that changed after it was judged: signed in again, it's a new grant", async () => {
    const found = await conn.tenant.withWorkspace(B, (tx) => shopifyLoginsFor(tx, vault, SHOP));
    const judged = await judgeShopifyLogins(found, {
      clientId: APP,
      uninstalledBy,
      grant: async () => "revoked",
    });
    const [login] = judged.ours;
    if (!login || judged.ours.length !== 1) throw new Error("expected B's one login");
    // Meanwhile, someone signs in again and the same login gets new credentials.
    await conn.tenant.withWorkspace(B, (tx) =>
      putCredentials(tx, vault, B, login.id, creds(SHOP, APP, "shpat_new")),
    );
    expect(
      await conn.tenant.withWorkspace(B, (tx) => eraseShopifyLogins(tx, SHOP, judged.ours)),
    ).toMatchObject({ connections: 0, logins: 0, changed: 1 });
  });

  it("erases what the app got from the store, one workspace at a time", async () => {
    // The connections only our app's logins serve (the one with no login is reported); our app's
    // logins for the store, one never connected and one saved before apps were recorded. The
    // broken login is counted and skipped, not fatal.
    expect(await redact(A)).toEqual({
      connections: 2,
      logins: 3,
      unreadable: 1,
      unclear: 2,
      loose: 1,
      shared: 1,
      changed: 0,
    });
    await conn.tenant.withWorkspace(A, async (tx) => {
      const left = await tx.select({ id: connections.id }).from(connections);
      // The custom app's connection to the same store (which our login also served), the other
      // store and the Meta account stay.
      // So does the connection the unreadable login serves: nothing goes on a guess.
      expect(left.map((c) => c.id).sort()).toEqual(
        [ids.customA, ids.otherA, ids.metaA, ids.brokenConnA, ids.orphanA].sort(),
      );
      // The shared connection keeps only the custom app's login.
      const links = await tx
        .select({ loginId: connectionLogins.loginId })
        .from(connectionLogins)
        .where(eq(connectionLogins.connectionId, ids.customA));
      expect(links.map((l) => l.loginId)).toEqual([ids.customLoginA]);
      const kept = await tx.select({ id: logins.id }).from(logins);
      expect(kept.map((l) => l.id).sort()).toEqual(
        [ids.customLoginA, ids.otherLoginA, ids.brokenA, ids.oldAppA, ids.liveA].sort(),
      );
    });
    // B's connection to the store is untouched until B's own turn.
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await tx.select({ id: connections.id }).from(connections)).toHaveLength(1);
    });
    // A store that came back: B's login, made after the uninstall, stays and is reported.
    uninstalledBy = new Date(Date.now() - 3_600_000);
    expect(await redact(B)).toEqual({
      connections: 0,
      logins: 0,
      unreadable: 0,
      unclear: 1,
      loose: 0,
      shared: 0,
      changed: 0,
    });
    uninstalledBy = new Date(Date.now() + 3_600_000);
    expect(await redact(B)).toEqual({
      connections: 1,
      logins: 1,
      unreadable: 0,
      unclear: 0,
      loose: 0,
      shared: 0,
      changed: 0,
    });
    // Again: nothing left to do.
    expect(await redact(A)).toEqual({
      connections: 0,
      logins: 0,
      unreadable: 1,
      unclear: 2,
      loose: 1,
      shared: 0,
      changed: 0,
    });
  });

  it("erases a removed connection to the store whose purge hasn't finished", async () => {
    const brandId = randomUUID();
    const [removed, otherStore] = [randomUUID(), randomUUID()];
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: brandId,
        name: "removed brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      for (const [id, shop] of [
        [removed, SHOP],
        [otherStore, OTHER],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: A,
          id,
          brandId,
          provider: "shopify",
          externalAccountId: shop,
          name: shop,
          enabled: false,
          inReports: false,
          removedAt: new Date(),
        });
      }
    });
    expect(await redact(A)).toMatchObject({ connections: 1, loose: 1 });
    const left = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ id: connections.id }).from(connections).where(eq(connections.brandId, brandId)),
    );
    // Another store's removed connection waits for its own purge.
    expect(left.map((c) => c.id)).toEqual([otherStore]);
  });
});
