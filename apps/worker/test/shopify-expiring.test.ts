// Shopify's expiring offline tokens in the core: the workspace app's secret lent to a refresh and
// never stored with the login, the rotated refresh token kept when two runs refresh at once, the
// 90-day expiry asking for a sign-in, an old login re-keyed by signing in again, and shop/redact
// telling a revoked expiring login from a live one.
import { randomBytes, randomUUID } from "node:crypto";
import { connector as shopify, ShopifyGrantGoneError } from "@backcast/connector-shopify";
import { freshCredentials, ReauthRequiredError } from "@backcast/connectors-sdk";
import {
  addPlatformApp,
  adoptShopifyLogin,
  brands,
  connect,
  connectionLogins,
  connections,
  credentialStore,
  envMasterKeyring,
  loginCredentials,
  logins,
  memberships,
  putCredentials,
  recordShopRedaction,
  users,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { carryOutShopRedaction } from "../src/shop-redact.ts";

const SHOP = "demo-shop.myshopify.com";
const APP = "demo-client-id";
const SECRET = "demo-client-secret-" + randomUUID();
const NOW = "2026-12-10T12:00:00Z";
const PAST = "2026-12-10T11:00:00Z";
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * A shop's token endpoint and Admin API as Shopify documents them: each refresh token works once
 * its predecessor is retired, a spent or revoked one answers 401 invalid_request, and only the
 * newest access token reads the shop.
 */
function fakeShop(refreshToken: string) {
  let live = { refresh: refreshToken, access: "" };
  let n = 0;
  const refreshes: string[] = [];
  let revoked = false;
  const http = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === "/admin/oauth/access_token") {
      const form = new URLSearchParams(await request.text());
      refreshes.push(form.get("refresh_token") ?? "");
      // Slow enough that a second run, unlocked, would send the same token meanwhile.
      await new Promise((r) => setTimeout(r, 50));
      if (form.get("client_secret") !== SECRET) {
        return Response.json({ error: "invalid_client" }, { status: 400 });
      }
      if (revoked || form.get("refresh_token") !== live.refresh) {
        return Response.json({ error: "invalid_request" }, { status: 401 });
      }
      n += 1;
      live = { refresh: `demo-refresh-${n + 1}`, access: `demo-access-${n + 1}` };
      return Response.json({
        access_token: live.access,
        expires_in: 3600,
        refresh_token: live.refresh,
        refresh_token_expires_in: 7776000,
        scope: "read_orders,read_all_orders",
      });
    }
    if (revoked || request.headers.get("x-shopify-access-token") !== live.access) {
      return new Response("", { status: 401 });
    }
    return Response.json({
      data: {
        shop: {
          name: "Demo",
          ianaTimezone: "UTC",
          currencyCode: "USD",
          myshopifyDomain: SHOP,
        },
      },
    });
  };
  return {
    http,
    refreshes,
    revoke: () => {
      revoked = true;
    },
    live: () => live,
  };
}

describe.runIf(adminUrl)("Shopify expiring offline tokens", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const ws = randomUUID();
  const user = randomUUID();
  const brandId = randomUUID();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_shopify_expiring");
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    await conn.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "ws", slug: `ws-${ws.slice(0, 8)}` });
      await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brandId,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await addPlatformApp(tx, vault, ws, {
        kind: "shopify",
        label: "Our app",
        clientId: APP,
        secret: SECRET,
        createdBy: user,
      });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  /** A Shopify login signed in through the app, its access token already expired. */
  async function expiringLogin(refreshToken: string, extra: Record<string, unknown> = {}) {
    const id = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(logins).values({
        workspaceId: ws,
        id,
        provider: "shopify",
        label: "Shopify",
        identityKey: id,
        createdAt: new Date("2026-12-01T00:00:00Z"),
      });
      await putCredentials(tx, vault, ws, id, {
        credentials: {
          shop: SHOP,
          accessToken: "demo-access-1",
          refreshToken,
          refreshTokenExpiresAt: "2027-03-01T00:00:00Z",
          clientId: APP,
          ...extra,
        },
        expiresAt: PAST,
      });
    });
    return id;
  }

  /** What's sealed for the login, opened without the store. */
  const sealed = (id: string) =>
    conn.tenant.withWorkspace(ws, async (tx) => {
      const [row] = await tx
        .select({ sealed: loginCredentials.sealed, expiresAt: loginCredentials.expiresAt })
        .from(loginCredentials)
        .where(eq(loginCredentials.loginId, id));
      if (!row) return null;
      const opened = await vault.decrypt(tx, row.sealed, `login:${id}:credentials`);
      return {
        credentials: JSON.parse(opened.reveal()) as Record<string, unknown>,
        expiresAt: row.expiresAt?.toISOString() ?? null,
      };
    });

  const refresh = (id: string, http: (r: Request) => Promise<Response>) =>
    freshCredentials(
      shopify,
      credentialStore(conn, vault, ws),
      { loginId: id, http, log: () => {}, signal: AbortSignal.timeout(10_000) },
      { now: NOW },
    );

  it("refreshes with the app's secret, which is lent and never stored", async () => {
    const id = await expiringLogin("demo-refresh-1");
    const shop = fakeShop("demo-refresh-1");
    const fresh = await refresh(id, shop.http);
    expect(fresh).toMatchObject({ accessToken: "demo-access-2", refreshToken: "demo-refresh-2" });
    const stored = await sealed(id);
    expect(stored).toEqual({
      credentials: {
        shop: SHOP,
        accessToken: "demo-access-2",
        refreshToken: "demo-refresh-2",
        // 90 days and an hour from the refresh, by the clock.
        refreshTokenExpiresAt: expect.stringMatching(/^20\d\d-/),
        clientId: APP,
      },
      expiresAt: expect.stringMatching(/^20\d\d-/),
    });
    expect(JSON.stringify(stored)).not.toContain(SECRET);
  });

  it("refreshes once when two runs ask at once, and both get the rotated token", async () => {
    const id = await expiringLogin("demo-refresh-1");
    const shop = fakeShop("demo-refresh-1");
    const [a, b] = await Promise.all([refresh(id, shop.http), refresh(id, shop.http)]);
    // The second waited on the login's lock, then found the first's saved pair still fresh.
    expect(shop.refreshes).toEqual(["demo-refresh-1"]);
    expect(a).toEqual(b);
    expect((await sealed(id))?.credentials.refreshToken).toBe(shop.live().refresh);
    // And the saved token is the one Shopify honours next.
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx
        .update(loginCredentials)
        .set({ expiresAt: new Date(PAST) })
        .where(eq(loginCredentials.loginId, id)),
    );
    expect(await refresh(id, shop.http)).toMatchObject({ refreshToken: "demo-refresh-3" });
  });

  it("asks for a sign-in once the refresh token is past its 90 days, saving nothing", async () => {
    const id = await expiringLogin("demo-refresh-1", {
      refreshTokenExpiresAt: "2026-12-01T00:00:00Z",
    });
    const before = await sealed(id);
    const shop = fakeShop("demo-refresh-1");
    await expect(refresh(id, shop.http)).rejects.toBeInstanceOf(ShopifyGrantGoneError);
    expect(shop.refreshes).toEqual([]);
    expect(await sealed(id)).toEqual(before);
  });

  it("exchanges a non-expiring sign-in for an expiring pair, and never stores the app secret", async () => {
    const id = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(logins).values({
        workspaceId: ws,
        id,
        provider: "shopify",
        label: "Shopify",
        identityKey: id,
        createdAt: new Date("2026-06-01T00:00:00Z"),
      });
      await putCredentials(tx, vault, ws, id, {
        credentials: { shop: SHOP, accessToken: "demo-offline-token", clientId: APP },
        expiresAt: null,
      });
    });
    const http = async (request: Request): Promise<Response> => {
      const form = new URLSearchParams(await request.text());
      if (form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:token-exchange") {
        return Response.json({ error: "unexpected_grant" }, { status: 400 });
      }
      if (
        form.get("subject_token") !== "demo-offline-token" ||
        form.get("client_secret") !== SECRET
      ) {
        return Response.json({ error: "invalid_subject_token" }, { status: 400 });
      }
      return Response.json({
        access_token: "demo-access-exchanged",
        expires_in: 3600,
        refresh_token: "demo-refresh-exchanged",
        refresh_token_expires_in: 7776000,
        scope: "read_orders,read_all_orders",
      });
    };
    const fresh = await refresh(id, http);
    expect(fresh).toMatchObject({
      accessToken: "demo-access-exchanged",
      refreshToken: "demo-refresh-exchanged",
      clientId: APP,
    });
    expect(fresh).not.toHaveProperty("exchangeOfflineToken");
    const stored = await sealed(id);
    expect(stored?.credentials).toEqual({
      shop: SHOP,
      accessToken: "demo-access-exchanged",
      refreshToken: "demo-refresh-exchanged",
      refreshTokenExpiresAt: expect.stringMatching(/^20\d\d-/),
      clientId: APP,
    });
    expect(stored?.expiresAt).toEqual(expect.stringMatching(/^20\d\d-/));
    expect(JSON.stringify(stored)).not.toContain(SECRET);
  });

  it("keeps a working token Shopify won't exchange, and asks again only a day later", async () => {
    const id = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(logins).values({
        workspaceId: ws,
        id,
        provider: "shopify",
        label: "Shopify",
        identityKey: id,
      });
      await putCredentials(tx, vault, ws, id, {
        credentials: { shop: SHOP, accessToken: "demo-offline-kept", clientId: APP },
        expiresAt: null,
      });
    });
    let asked = 0;
    const refuses = async (): Promise<Response> => {
      asked += 1;
      return Response.json({ error: "invalid_request" }, { status: 400 });
    };
    // A refusal is no sign-in: the same token comes back, and the login stays as it was.
    const fresh = await refresh(id, refuses);
    expect(fresh).toMatchObject({ accessToken: "demo-offline-kept", clientId: APP });
    expect(asked).toBe(1);
    const stored = await sealed(id);
    expect(stored).toEqual({
      credentials: {
        shop: SHOP,
        accessToken: "demo-offline-kept",
        clientId: APP,
        offlineExchangeRefusedAt: expect.stringMatching(/^20\d\d-/),
      },
      expiresAt: null,
    });
    expect(JSON.stringify(stored)).not.toContain(SECRET);
    const [login] = await conn.tenant.withWorkspace(ws, (tx) =>
      tx.select({ status: logins.status }).from(logins).where(eq(logins.id, id)),
    );
    expect(login?.status).toBe("ok");
    // The next read within a day uses the token without asking Shopify again.
    expect(await refresh(id, refuses)).toMatchObject({ accessToken: "demo-offline-kept" });
    expect(asked).toBe(1);
    // A day on, it's asked again, and the refusal's time moves on.
    const dayAgo = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    await conn.tenant.withWorkspace(ws, (tx) =>
      putCredentials(tx, vault, ws, id, {
        credentials: {
          shop: SHOP,
          accessToken: "demo-offline-kept",
          clientId: APP,
          offlineExchangeRefusedAt: dayAgo,
        },
        expiresAt: null,
      }),
    );
    expect(await refresh(id, refuses)).toMatchObject({ accessToken: "demo-offline-kept" });
    expect(asked).toBe(2);
    const later = (await sealed(id))?.credentials as { offlineExchangeRefusedAt?: string };
    expect(Date.parse(later.offlineExchangeRefusedAt ?? "")).toBeGreaterThan(Date.parse(dayAgo));
  });

  it("leaves a non-expiring sign-in alone when its app is no longer in the workspace", async () => {
    const id = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(logins).values({
        workspaceId: ws,
        id,
        provider: "shopify",
        label: "Shopify",
        identityKey: id,
      });
      await putCredentials(tx, vault, ws, id, {
        credentials: { shop: SHOP, accessToken: "demo-offline-token", clientId: "gone-app" },
        expiresAt: null,
      });
    });
    const calls: string[] = [];
    const http = async (request: Request): Promise<Response> => {
      calls.push(new URL(request.url).pathname);
      return Response.json({});
    };
    await expect(refresh(id, http)).resolves.toMatchObject({
      accessToken: "demo-offline-token",
      clientId: "gone-app",
    });
    expect(calls).toEqual([]);
    expect(await sealed(id)).toMatchObject({
      credentials: { accessToken: "demo-offline-token" },
      expiresAt: null,
    });
  });

  it("refreshes a pasted app with its own secret, not by exchanging the token", async () => {
    const id = randomUUID();
    const own = "demo-org-secret";
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(logins).values({
        workspaceId: ws,
        id,
        provider: "shopify",
        label: "Shopify",
        identityKey: id,
      });
      await putCredentials(tx, vault, ws, id, {
        credentials: {
          shop: SHOP,
          accessToken: "demo-cc-access",
          clientId: "demo-org-app",
          clientSecret: own,
        },
        expiresAt: PAST,
      });
    });
    let grant = "";
    let sentSecret = "";
    const http = async (request: Request): Promise<Response> => {
      const form = new URLSearchParams(await request.text());
      grant = form.get("grant_type") ?? "";
      sentSecret = form.get("client_secret") ?? "";
      return Response.json({ access_token: "demo-cc-next", expires_in: 86399 });
    };
    const fresh = await refresh(id, http);
    expect(grant).toBe("client_credentials");
    expect(sentSecret).toBe(own);
    expect(fresh).toMatchObject({ accessToken: "demo-cc-next", clientSecret: own });
    expect(fresh).not.toHaveProperty("refreshToken");
    expect((await sealed(id))?.credentials).toMatchObject({
      accessToken: "demo-cc-next",
      clientSecret: own,
    });
    expect((await sealed(id))?.credentials).not.toHaveProperty("refreshToken");
  });

  it("asks for a sign-in, without calling the grant gone, once the app is removed", async () => {
    const id = await expiringLogin("demo-refresh-1", { clientId: "another-app" });
    const error = await refresh(id, fakeShop("demo-refresh-1").http).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(error).not.toBeInstanceOf(ShopifyGrantGoneError);
  });

  it("re-keys a login made before expiring tokens when the store signs in again", async () => {
    const old = randomUUID();
    const pasted = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      for (const [id, clientId] of [
        [old, APP],
        [pasted, "pasted"],
      ] as const) {
        await tx.insert(logins).values({
          workspaceId: ws,
          id,
          provider: "shopify",
          label: "Shopify",
          identityKey: `fingerprint-${id}`,
        });
        await putCredentials(tx, vault, ws, id, {
          credentials: { shop: "older-shop.myshopify.com", accessToken: "shpat_old", clientId },
          expiresAt: null,
        });
      }
    });
    const grant = { shop: "older-shop.myshopify.com", clientId: APP, identityKey: "grant-key" };
    const adopted = await conn.tenant.withWorkspace(ws, (tx) =>
      adoptShopifyLogin(tx, vault, grant),
    );
    expect(adopted).toBe(old);
    // Once the key is taken, signing in again just updates that login.
    expect(
      await conn.tenant.withWorkspace(ws, (tx) => adoptShopifyLogin(tx, vault, grant)),
    ).toBeNull();
    const keys = await conn.tenant.withWorkspace(ws, (tx) =>
      tx.select({ id: logins.id, key: logins.identityKey }).from(logins),
    );
    expect(keys.find((k) => k.id === old)?.key).toBe("grant-key");
    expect(keys.find((k) => k.id === pasted)?.key).toBe(`fingerprint-${pasted}`);
  });

  describe("shop/redact", () => {
    async function connectedLogin(refreshToken: string) {
      const loginId = await expiringLogin(refreshToken);
      const connectionId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connectionId,
          brandId,
          provider: "shopify",
          externalAccountId: SHOP,
          name: SHOP,
        });
        await tx.insert(connectionLogins).values({
          workspaceId: ws,
          connectionId,
          loginId,
          provider: "shopify",
          priority: 0,
        });
      });
      return { loginId, connectionId };
    }
    const redact = async (http: (r: Request) => Promise<Response>, at: string) => {
      const redactionId = await conn.tenant.withWorkspace(ws, (tx) =>
        recordShopRedaction(tx, ws, { clientId: APP, shop: SHOP, uninstalledBy: new Date(at) }),
      );
      return carryOutShopRedaction(
        { db: conn, vault, log: quiet, http, now: () => new Date(NOW) },
        { workspaceId: ws, redactionId },
      );
    };
    const has = async (id: string) =>
      (
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.select().from(connections).where(eq(connections.id, id)),
        )
      ).length > 0;

    it("keeps an expiring login the store still honours, refreshing it safely", async () => {
      // Every login of the store is judged, so start from none.
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.delete(logins).where(eq(logins.provider, "shopify")),
      );
      await conn.tenant.withWorkspace(ws, (tx) => tx.delete(connections));
      const { loginId, connectionId } = await connectedLogin("demo-refresh-1");
      const shop = fakeShop("demo-refresh-1");
      expect(await redact(shop.http, "2026-12-08T00:00:00Z")).toBe("review");
      expect(await has(connectionId)).toBe(true);
      // The refresh it made to ask was saved, so the login still works.
      expect((await sealed(loginId))?.credentials.refreshToken).toBe(shop.live().refresh);
    });

    it("erases an expiring login whose refresh token the uninstall revoked", async () => {
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.delete(logins).where(eq(logins.provider, "shopify")),
      );
      await conn.tenant.withWorkspace(ws, (tx) => tx.delete(connections));
      const { loginId, connectionId } = await connectedLogin("demo-refresh-1");
      const shop = fakeShop("demo-refresh-1");
      shop.revoke();
      expect(await redact(shop.http, "2026-12-09T00:00:00Z")).toBe("erased");
      expect(await has(connectionId)).toBe(false);
      expect(await sealed(loginId)).toBeNull();
    });
  });
});
