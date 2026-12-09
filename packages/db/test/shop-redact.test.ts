// Shopify's shop/redact: a store's connections, their data and their now-unused logins go, in each
// workspace that had them, and nothing else does.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  envMasterKeyring,
  logins,
  putCredentials,
  redactShopifyShop,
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

describe.runIf(adminUrl)("redacting a Shopify store", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const ids = {
    shopA: randomUUID(),
    otherA: randomUUID(),
    metaA: randomUUID(),
    shopB: randomUUID(),
    loginA: randomUUID(), // signs in to SHOP only
    sharedA: randomUUID(), // a login that also serves OTHER
    loginB: randomUUID(),
    pendingA: randomUUID(), // signed in to SHOP, never connected
    pendingOtherA: randomUUID(), // signed in to OTHER, never connected
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_shop_redact");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const ws of [A, B]) {
      const brandId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "ws", slug: `ws-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        const shop = (id: string, externalAccountId: string, provider = "shopify") => ({
          workspaceId: ws,
          id,
          brandId,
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
        const link = (connectionId: string, loginId: string, priority = 0) => ({
          workspaceId: ws,
          connectionId,
          loginId,
          provider: "shopify",
          priority,
        });
        if (ws === A) {
          await tx
            .insert(connections)
            .values([
              shop(ids.shopA, SHOP),
              shop(ids.otherA, OTHER),
              shop(ids.metaA, SHOP, "meta-ads"),
            ]);
          await tx
            .insert(logins)
            .values([
              login(ids.loginA),
              login(ids.sharedA),
              login(ids.pendingA),
              login(ids.pendingOtherA),
            ]);
          for (const [id, shopDomain] of [
            [ids.loginA, SHOP],
            [ids.sharedA, OTHER],
            [ids.pendingA, SHOP],
            [ids.pendingOtherA, OTHER],
          ] as const) {
            await putCredentials(tx, vault, ws, id, {
              credentials: { shop: shopDomain, accessToken: "shpat_test" },
              expiresAt: null,
            });
          }
          await tx
            .insert(connectionLogins)
            .values([
              link(ids.shopA, ids.loginA),
              link(ids.shopA, ids.sharedA, 1),
              link(ids.otherA, ids.sharedA),
            ]);
        } else {
          await tx.insert(connections).values(shop(ids.shopB, SHOP));
          await tx.insert(logins).values(login(ids.loginB));
          await putCredentials(tx, vault, ws, ids.loginB, {
            credentials: { shop: SHOP, accessToken: "shpat_test" },
            expiresAt: null,
          });
          await tx.insert(connectionLogins).values(link(ids.shopB, ids.loginB));
        }
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("lists every workspace for the system role", async () => {
    const system = systemDatabase(db.systemUrl);
    try {
      expect((await system.workspaceIds()).sort()).toEqual([A, B].sort());
    } finally {
      await system.close();
    }
  });

  it("refuses anything but a myshopify.com domain", async () => {
    await expect(
      conn.tenant.withWorkspace(A, (tx) => redactShopifyShop(tx, vault, "evil.example.com")),
    ).rejects.toThrow("myshopify.com");
  });

  it("removes the store's connections and its unused logins, one workspace at a time", async () => {
    // Its connection; the login only it used; the login signed in to it but never connected.
    expect(await conn.tenant.withWorkspace(A, (tx) => redactShopifyShop(tx, vault, SHOP))).toEqual({
      connections: 1,
      logins: 2,
    });
    await conn.tenant.withWorkspace(A, async (tx) => {
      const left = await tx.select({ id: connections.id }).from(connections);
      // The other store and the Meta account that happens to share the name stay.
      expect(left.map((c) => c.id).sort()).toEqual([ids.otherA, ids.metaA].sort());
      const kept = await tx.select({ id: logins.id }).from(logins);
      // The login that still serves the other store stays, and so does one pending for it.
      expect(kept.map((l) => l.id).sort()).toEqual([ids.sharedA, ids.pendingOtherA].sort());
      const links = await tx
        .select()
        .from(connectionLogins)
        .where(eq(connectionLogins.connectionId, ids.shopA));
      expect(links).toEqual([]);
    });
    // B's connection to the same store is untouched until B's own turn.
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await tx.select({ id: connections.id }).from(connections)).toHaveLength(1);
    });
    expect(await conn.tenant.withWorkspace(B, (tx) => redactShopifyShop(tx, vault, SHOP))).toEqual({
      connections: 1,
      logins: 1,
    });
    // Again: nothing left to do.
    expect(await conn.tenant.withWorkspace(A, (tx) => redactShopifyShop(tx, vault, SHOP))).toEqual({
      connections: 0,
      logins: 0,
    });
  });
});
