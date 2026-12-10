import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  envMasterKeyring,
  isNonExpiringShopifySignIn,
  logins,
  putCredentials,
  shopifyConnectionsToReconnect,
  Vault,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const SHOP = "reconnect-store.myshopify.com";
const when = new Date("2026-06-01T00:00:00Z");

describe("a non-expiring Shopify sign-in", () => {
  const signIn = { shop: SHOP, accessToken: "shpat_test", clientId: "app" };

  it("is one with no expiry, no refresh token and a workspace app", () => {
    expect(isNonExpiringShopifySignIn(signIn, null)).toBe(true);
    expect(isNonExpiringShopifySignIn({ shop: SHOP, accessToken: "t" }, null)).toBe(true);
  });

  it("leaves a pasted token, a pasted app and an expiring pair", () => {
    expect(isNonExpiringShopifySignIn({ ...signIn, clientId: "pasted" }, null)).toBe(false);
    expect(isNonExpiringShopifySignIn({ ...signIn, clientSecret: "secret" }, null)).toBe(false);
    expect(isNonExpiringShopifySignIn({ ...signIn, refreshToken: "r" }, null)).toBe(false);
    expect(isNonExpiringShopifySignIn(signIn, when)).toBe(false);
    expect(isNonExpiringShopifySignIn(null, null)).toBe(false);
    expect(isNonExpiringShopifySignIn({ ...signIn, clientId: "" }, null)).toBe(false);
  });
});

describe.runIf(adminUrl)("which connections to ask to reconnect", () => {
  const A = randomUUID();
  const B = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const signIn = randomUUID();
  const pasted = randomUUID();
  const expiring = randomUUID();
  const pastedApp = randomUUID();
  const removed = randomUUID();
  const other = randomUUID();
  const signInConn = randomUUID();
  const pastedConn = randomUUID();
  const expiringConn = randomUUID();
  const pastedAppConn = randomUUID();
  const removedConn = randomUUID();
  const otherConn = randomUUID();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_shopify_reconnect");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    const stored = (credentials: Record<string, unknown>, expiresAt: string | null = null) => ({
      credentials,
      expiresAt,
    });
    for (const [ws, loginId, connectionId, credentials, expiresAt, gone] of [
      [A, signIn, signInConn, { shop: SHOP, accessToken: "t", clientId: "app" }, null, false],
      [A, pasted, pastedConn, { shop: SHOP, accessToken: "t", clientId: "pasted" }, null, false],
      [
        A,
        expiring,
        expiringConn,
        { shop: SHOP, accessToken: "t", clientId: "app", refreshToken: "r" },
        "2026-12-01T00:00:00.000Z",
        false,
      ],
      [
        A,
        pastedApp,
        pastedAppConn,
        { shop: SHOP, accessToken: "t", clientId: "theirs", clientSecret: "s" },
        null,
        false,
      ],
      [A, removed, removedConn, { shop: SHOP, accessToken: "t", clientId: "app" }, null, true],
      [B, other, otherConn, { shop: SHOP, accessToken: "t", clientId: "app" }, null, false],
    ] as const) {
      const brandId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: "ws", slug: `ws-${ws.slice(0, 8)}` })
          .onConflictDoNothing();
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connectionId,
          brandId,
          provider: "shopify",
          externalAccountId: `${connectionId.slice(0, 8)}.myshopify.com`,
          name: "shop",
          enabled: !gone,
          inReports: !gone,
          removedAt: gone ? when : null,
        });
        await tx.insert(logins).values({
          workspaceId: ws,
          id: loginId,
          provider: "shopify",
          label: "Shopify",
          identityKey: loginId,
        });
        await putCredentials(tx, vault, ws, loginId, stored(credentials, expiresAt));
        await tx.insert(connectionLogins).values({
          workspaceId: ws,
          connectionId,
          loginId,
          provider: "shopify",
          priority: 0,
        });
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("names only this workspace's non-expiring sign-ins, and not the credentials", async () => {
    const seen = await conn.tenant.withWorkspace(A, (tx) =>
      shopifyConnectionsToReconnect(tx, vault),
    );
    expect(seen).toEqual([signInConn]);
    expect(JSON.stringify(seen)).not.toContain("shpat");
    const otherSeen = await conn.tenant.withWorkspace(B, (tx) =>
      shopifyConnectionsToReconnect(tx, vault),
    );
    expect(otherSeen).toEqual([otherConn]);
  });
});
