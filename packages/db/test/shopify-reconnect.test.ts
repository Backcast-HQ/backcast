import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  envMasterKeyring,
  isNonExpiringShopifySignIn,
  loginCredentials,
  logins,
  platformApps,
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
  const TOKEN = "shpat_demo_never_expires";
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const brandA = randomUUID();
  const otherBrandA = randomUUID();
  const brandB = randomUUID();
  const old = (clientId?: string, extra: Record<string, unknown> = {}) => ({
    shop: SHOP,
    accessToken: TOKEN,
    ...(clientId === undefined ? {} : { clientId }),
    ...extra,
  });
  // Connections, by what they hold. "ours" is an app the workspace still has; "gone" isn't.
  const c = {
    missingApp: randomUUID(),
    noApp: randomUUID(),
    exchanges: randomUUID(),
    refused: randomUUID(),
    paused: randomUUID(),
    pasted: randomUUID(),
    expiring: randomUUID(),
    pastedApp: randomUUID(),
    removed: randomUUID(),
    mixed: randomUUID(),
    behind: randomUUID(),
    ahead: randomUUID(),
    sharedOne: randomUUID(),
    sharedTwo: randomUUID(),
    needsSignIn: randomUUID(),
    unreadable: randomUUID(),
    otherBrand: randomUUID(),
    other: randomUUID(),
    otherOurs: randomUUID(),
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_shopify_reconnect");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const [ws, brandId] of [
      [A, brandA],
      [A, otherBrandA],
      [B, brandB],
    ] as const) {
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
      });
    }
    // Only workspace A has the app "ours".
    await conn.tenant.withWorkspace(A, async (tx) => {
      const id = randomUUID();
      await tx.insert(platformApps).values({
        workspaceId: A,
        id,
        kind: "shopify",
        label: "Ours",
        clientId: "ours",
        sealed: await vault.encrypt(tx, "demo-app-secret", `platform_app:${id}`),
        createdBy: null,
      });
    });
    const connection = (
      ws: string,
      brandId: string,
      id: string,
      opts: { enabled?: boolean; removed?: boolean } = {},
    ) =>
      conn.tenant.withWorkspace(ws, (tx) =>
        tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId,
          provider: "shopify",
          externalAccountId: `${id.slice(0, 8)}.myshopify.com`,
          name: "shop",
          enabled: (opts.enabled ?? true) && !opts.removed,
          inReports: !opts.removed,
          removedAt: opts.removed ? when : null,
        }),
      );
    const login = (
      ws: string,
      serves: string[],
      credentials: Record<string, unknown>,
      opts: { expiresAt?: string; status?: "ok" | "reauth_required"; priority?: number } = {},
    ) =>
      conn.tenant.withWorkspace(ws, async (tx) => {
        const loginId = randomUUID();
        await tx.insert(logins).values({
          workspaceId: ws,
          id: loginId,
          provider: "shopify",
          label: "Shopify",
          identityKey: loginId,
          status: opts.status ?? "ok",
        });
        await putCredentials(tx, vault, ws, loginId, {
          credentials,
          expiresAt: opts.expiresAt ?? null,
        });
        for (const connectionId of serves) {
          await tx.insert(connectionLogins).values({
            workspaceId: ws,
            connectionId,
            loginId,
            provider: "shopify",
            priority: opts.priority ?? 0,
          });
        }
        return loginId;
      });

    for (const id of Object.values(c)) {
      if (id === c.other || id === c.otherOurs) await connection(B, brandB, id);
      else if (id === c.otherBrand) await connection(A, otherBrandA, id);
      else if (id === c.paused) await connection(A, brandA, id, { enabled: false });
      else if (id === c.removed) await connection(A, brandA, id, { removed: true });
      else await connection(A, brandA, id);
    }
    await login(A, [c.missingApp], old("gone"));
    await login(A, [c.noApp], old());
    await login(A, [c.exchanges], old("ours"));
    await login(A, [c.refused], old("ours", { offlineExchangeRefusedAt: when.toISOString() }));
    await login(A, [c.paused], old("ours"));
    await login(A, [c.pasted], old("pasted"));
    await login(A, [c.expiring], old("ours", { refreshToken: "r" }), {
      expiresAt: "2026-12-01T00:00:00.000Z",
    });
    await login(A, [c.pastedApp], old("theirs", { clientSecret: "s" }));
    await login(A, [c.removed], old("gone"));
    // An old sign-in and a new expiring one on the same store: the new one carries it.
    await login(A, [c.mixed], old("gone"));
    await login(A, [c.mixed], old("ours", { refreshToken: "r" }), {
      expiresAt: "2026-12-01T00:00:00.000Z",
      priority: 1,
    });
    // Two old sign-ins: a sync uses the first, so only the first gets exchanged.
    await login(A, [c.behind], old("gone"));
    await login(A, [c.behind], old("ours"), { priority: 1 });
    await login(A, [c.ahead], old("ours"));
    await login(A, [c.ahead], old("gone"), { priority: 1 });
    await login(A, [c.sharedOne, c.sharedTwo], old("gone"));
    await login(A, [c.needsSignIn], old("gone"), { status: "reauth_required" });
    // Sealed for another login, so it can't be opened under this one.
    const unreadable = await login(A, [c.unreadable], old("gone"));
    const donor = await login(A, [], old("gone"));
    await conn.tenant.withWorkspace(A, async (tx) => {
      const [from] = await tx
        .select({ sealed: loginCredentials.sealed })
        .from(loginCredentials)
        .where(eq(loginCredentials.loginId, donor));
      await tx
        .update(loginCredentials)
        .set({ sealed: from?.sealed ?? "" })
        .where(eq(loginCredentials.loginId, unreadable));
    });
    await login(A, [c.otherBrand], old("gone"));
    await login(B, [c.other], old("gone"));
    // B has no app "ours", so its sign-in won't move by itself.
    await login(B, [c.otherOurs], old("ours"));
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("names only this workspace's sign-ins that won't move by themselves, not the credentials", async () => {
    const seen = await conn.tenant.withWorkspace(A, (tx) =>
      shopifyConnectionsToReconnect(tx, vault),
    );
    expect(new Set(seen)).toEqual(
      new Set([
        c.missingApp,
        c.noApp,
        c.refused,
        c.paused,
        c.behind,
        c.sharedOne,
        c.sharedTwo,
        c.otherBrand,
      ]),
    );
    expect(JSON.stringify(seen)).not.toContain(TOKEN);
    const otherSeen = await conn.tenant.withWorkspace(B, (tx) =>
      shopifyConnectionsToReconnect(tx, vault),
    );
    expect(new Set(otherSeen)).toEqual(new Set([c.other, c.otherOurs]));
  });

  it("keeps to one brand when asked", async () => {
    const seen = await conn.tenant.withWorkspace(A, (tx) =>
      shopifyConnectionsToReconnect(tx, vault, { brandId: otherBrandA }),
    );
    expect(seen).toEqual([c.otherBrand]);
    const none = await conn.tenant.withWorkspace(A, (tx) =>
      shopifyConnectionsToReconnect(tx, vault, { brandId: brandB }),
    );
    expect(none).toEqual([]);
  });
});
