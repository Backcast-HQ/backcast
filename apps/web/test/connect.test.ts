// Adding a login and connecting an account, against a real database and a fake connector: nothing
// here calls a platform. Credentials end up sealed, the same login is reused, and a failed check
// saves nothing.
import { randomBytes, randomUUID } from "node:crypto";
import {
  AccessDeniedError,
  ReauthRequiredError,
  type AccountInfo,
  type ConnectorDefinition,
} from "@backcast/connectors-sdk";
import {
  brands,
  connect,
  envMasterKeyring,
  ConnectionRemovingError,
  credentialStore,
  getLogin,
  linkedLogins,
  listBrandConnections,
  MasterKeyError,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addLogin,
  connectAccount,
  connectAccounts,
  ConnectError,
  connectSource,
  withLogin,
  failureMessage,
  loginAccounts,
  MAX_ACCOUNTS,
  readCredentials,
  signInFailure,
  typedAccountId,
  type ConnectDeps,
  type ProviderSetup,
} from "../lib/connect.ts";
import { OAUTH_OUTCOMES } from "../lib/oauth-copy.ts";
import { CloudProjectNotApprovedError } from "@backcast/connector-google-ads";
import { UnregisteredProjectError } from "@backcast/connector-merchant-center";
import { providerSetup } from "../lib/connectors.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const KEY = "pk_fake-key-not-real-0001";
let revoked = false;
/** What the fakes' account lists do: list, list nothing, or refuse to list. */
let listing: "ok" | "empty" | "refused" | "test-only project" = "ok";
const list = (accounts: AccountInfo[]) => {
  if (listing === "refused") throw new AccessDeniedError("listing is off");
  if (listing === "test-only project") throw new CloudProjectNotApprovedError();
  return listing === "empty" ? [] : accounts;
};
let brokenRefresh = false;

const ACCOUNTS: AccountInfo[] = [
  { id: "acct-1", name: "Store one", timeZone: null, currency: null },
  { id: "acct-2", name: "Store two", timeZone: "Europe/Paris", currency: "EUR" },
  { id: "denied", name: "No access", timeZone: "UTC", currency: "USD" },
];

// Discovery only, so no streams: defineConnector would want at least one.
const define = <C, K>(c: ConnectorDefinition<C, K>) => c;

const keyed = define<{ accountId: string }, { apiKey: string }>({
  id: "fake-keyed",
  name: "Fake keyed",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com" },
  configSchema: z.object({ accountId: z.string().regex(/^[a-z0-9-]+$/) }),
  credentialsSchema: z.object({ apiKey: z.string().regex(/^pk_/) }),
  rateLimit: { concurrency: 1 },
  streams: [],
  listAccounts: async () => {
    if (revoked) throw new ReauthRequiredError("key revoked");
    return list(ACCOUNTS);
  },
  // Every listed account, and one the list leaves out ("unlisted"), as a platform's can.
  describeAccount: async (ctx) => {
    // "alias-1" is another way to write acct-1; "unauthorized" is refused in words that blame
    // the login, as Meta's ads_read errors do.
    if (ctx.config.accountId === "unauthorized") throw new ReauthRequiredError("no ads_read");
    const id = ctx.config.accountId === "alias-1" ? "acct-1" : ctx.config.accountId;
    if (id !== "unlisted" && !ACCOUNTS.some((a) => a.id === id)) {
      throw new AccessDeniedError("no such account");
    }
    return { id, name: `Described ${id}`, timeZone: "America/Chicago", currency: "USD" };
  },
  check: async (ctx) =>
    ctx.config.accountId === "denied" ? { ok: false, reason: "no read scope" } : { ok: true },
});

let refreshedWith: unknown;
const oauth = define<{ accountId: string }, { refreshToken: string; accessToken: string }>({
  id: "fake-oauth",
  name: "Fake OAuth",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com" },
  configSchema: z.object({ accountId: z.string() }),
  credentialsSchema: z.object({ refreshToken: z.string(), accessToken: z.string().min(1) }),
  rateLimit: { concurrency: 1 },
  streams: [],
  async refresh(ctx) {
    refreshedWith = ctx.credentials;
    if (ctx.credentials.refreshToken === "revoked") throw new ReauthRequiredError("revoked");
    return {
      credentials: { ...ctx.credentials, accessToken: brokenRefresh ? "" : "fresh-access" },
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
  },
  identityKey: async () => "user-42",
  listAccounts: async () => list([ACCOUNTS[1] as AccountInfo]),
  check: async () => ({ ok: true }),
});

const keyedSetup: ProviderSetup = {
  id: "fake-keyed",
  name: "Fake keyed",
  connector: keyed as never,
  pasteHelp: "",
  fields: [{ name: "apiKey", label: "API key", secret: true }],
  configFor: (a) => ({ accountId: a.id }),
  emptyHelp: "",
  typedId: { label: "Account ID", help: "Lower case.", normalize: (v) => v.replace(/^id:/, "") },
};
// The keyed connector, but its credentials also keep the app they were granted to (as Shopify's do).
const grantedSetup: ProviderSetup = {
  ...keyedSetup,
  id: "fake-granted",
  connector: {
    ...keyed,
    id: "fake-granted",
    credentialsSchema: z.object({
      apiKey: z.string().regex(/^pk_/),
      clientId: z.string().optional(),
    }),
  } as never,
};
// Klaviyo's shape: an app's install on one account, with tokens new at every sign-in.
const install = define<
  { accountId: string },
  { clientId: string; clientSecret: string; refreshToken: string; accessToken: string }
>({
  id: "klaviyo",
  name: "Klaviyo",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com" },
  configSchema: z.object({ accountId: z.string() }),
  credentialsSchema: z.object({
    clientId: z.string(),
    clientSecret: z.string(),
    refreshToken: z.string(),
    accessToken: z.string(),
  }),
  rateLimit: { concurrency: 1 },
  streams: [],
  listAccounts: async (ctx) =>
    list([
      (ctx.credentials.accessToken.endsWith("other") ? ACCOUNTS[0] : ACCOUNTS[1]) as AccountInfo,
    ]),
  check: async () => ({ ok: true }),
});
const installSetup: ProviderSetup = {
  ...keyedSetup,
  id: "klaviyo",
  name: "Klaviyo",
  connector: install as never,
};

const oauthSetup: ProviderSetup = {
  id: "fake-oauth",
  name: "Fake OAuth",
  connector: oauth as never,
  pasteHelp: "",
  fields: [{ name: "refreshToken", label: "Refresh token", secret: true }],
  refreshFirst: true,
  configFor: (a) => ({ accountId: a.id }),
  emptyHelp: "",
};

// A source the person names (as a sheet's link) instead of picking: listing accounts must never
// be called for it.
const table = define<{ sheet: string; cols: string[] }, { apiKey: string }>({
  id: "fake-table",
  name: "Fake table",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com" },
  credentialsSchema: z.object({ apiKey: z.string().regex(/^pk_/) }),
  rateLimit: { concurrency: 1 },
  streams: [],
  configSchema: z.object({ sheet: z.string().min(1), cols: z.array(z.string()).min(1) }),
  listAccounts: async () => {
    throw new Error("a named source lists no accounts");
  },
  describeAccount: async (ctx) => ({
    id: ctx.config.sheet,
    name: "The platform's own name",
    timeZone: null,
    currency: null,
  }),
  check: async (ctx) =>
    ctx.config.sheet === "bad" ? { ok: false, reason: "no such column" } : { ok: true },
});
const tableSetup: ProviderSetup = {
  ...keyedSetup,
  id: "fake-table",
  name: "Fake table",
  connector: table as never,
  source: "table",
  configFor: () => ({}),
};

describe.runIf(adminUrl)("connecting an account", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  let deps: ConnectDeps;
  const vault = new Vault(
    envMasterKeyring({
      BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
    } as unknown as NodeJS.ProcessEnv),
  );
  const logged: string[] = [];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_connect");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.url });
    await raw.connect();
    for (const ws of [A, B]) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w-${ws.slice(0, 8)}` });
        if (ws === A) {
          await tx.insert(brands).values({
            workspaceId: A,
            id: brand,
            name: "brand",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
    deps = {
      db: conn,
      vault,
      workspaceId: A,
      write: (fn) => conn.tenant.withWorkspace(A, fn),
      http: () => Promise.reject(new Error("no platform calls in tests")),
      log: (message, fields) => logged.push(JSON.stringify({ message, fields })),
      now: () => new Date("2026-12-07T12:00:00Z"),
    };
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("reads the form's fields, and names a missing one", () => {
    expect(readCredentials(keyedSetup, { apiKey: `  ${KEY} `, other: "x" })).toEqual({
      apiKey: KEY,
    });
    expect(() => readCredentials(keyedSetup, { apiKey: " " })).toThrow("API key is required.");
  });

  it("refuses credentials the connector's schema refuses, without quoting them", async () => {
    const error = await addLogin(deps, keyedSetup, { apiKey: "sk_wrong-kind" }).catch((e) => e);
    expect(error).toBeInstanceOf(ConnectError);
    expect(String(error.message)).toContain("API key");
    expect(String(error.message)).not.toContain("sk_wrong-kind");
  });

  it("saves a key once, sealed, and reuses the login when it's added again", async () => {
    const first = await addLogin(deps, keyedSetup, { apiKey: KEY });
    const again = await addLogin(deps, keyedSetup, { apiKey: KEY });
    const other = await addLogin(deps, keyedSetup, { apiKey: `${KEY}-2` });
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    const rows = await raw.query(
      "select l.identity_key, c.sealed from logins l join login_credentials c on c.login_id = l.id",
    );
    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows as { identity_key: string; sealed: string }[]) {
      expect(row.identity_key).toMatch(/^fp1\./);
      expect(row.sealed).toMatch(/^tv1\./);
      expect(`${row.identity_key}${row.sealed}`).not.toContain("fake-key");
    }
    expect(logged.join("\n")).not.toContain(KEY);
  });

  it("records when a pasted token made to expire stops working (ADR 0048)", async () => {
    const expiring: ProviderSetup = {
      ...keyedSetup,
      id: "fake-expiring",
      connector: { ...keyed, id: "fake-expiring" } as never,
      tokenExpiry: async () => "2027-03-01T00:00:00.000Z",
    };
    const login = await addLogin(deps, expiring, { apiKey: `${KEY}-expiring` });
    const stored = await credentialStore(conn, vault, A).withLock(login, async (s) => s);
    expect(stored).toEqual({
      credentials: { apiKey: `${KEY}-expiring` },
      expiresAt: "2027-03-01T00:00:00.000Z",
    });
  });

  it("records the app a sign-in granted, without it changing which login it is", async () => {
    // A login saved before the app was recorded, then the same sign-in again with it.
    const before = await addLogin(deps, grantedSetup, { apiKey: `${KEY}-granted` });
    const after = await addLogin(
      deps,
      grantedSetup,
      { apiKey: `${KEY}-granted` },
      { grantedTo: "app-client-id" },
    );
    expect(after).toBe(before);
    const credentials = await credentialStore(conn, vault, A).withLock(
      after,
      async (stored) => stored.credentials,
    );
    expect(credentials).toEqual({ apiKey: `${KEY}-granted`, clientId: "app-client-id" });
  });

  it("keys a Klaviyo sign-in by the app's install on the account, not its tokens", async () => {
    const signIn = (clientId: string, token: string) =>
      addLogin(deps, installSetup, {
        clientId,
        clientSecret: "fake-secret",
        refreshToken: `refresh-${token}`,
        accessToken: `access-${token}`,
      });
    const first = await signIn("app-1", "a");
    // Signing in again through the same app to the same account updates that login.
    expect(await signIn("app-1", "b")).toBe(first);
    const credentials = await credentialStore(conn, vault, A).withLock(
      first,
      async (stored) => stored.credentials,
    );
    expect(credentials).toMatchObject({ refreshToken: "refresh-b", accessToken: "access-b" });
    // Another app, or another account, is another login.
    expect(await signIn("app-2", "c")).not.toBe(first);
    expect(await signIn("app-1", "other")).not.toBe(first);
  });

  it("keys a Shopify sign-in by the app's grant on the shop, moving an older login onto it", async () => {
    const setup = providerSetup("shopify");
    if (!setup) throw new Error("shopify must be set up");
    const shop = "keyed-shop.myshopify.com";
    const shopDeps: ConnectDeps = {
      ...deps,
      http: async () =>
        Response.json({
          data: {
            shop: {
              name: "Keyed",
              ianaTimezone: "UTC",
              currencyCode: "USD",
              myshopifyDomain: shop,
            },
          },
        }),
    };
    // Signed in before expiring tokens: a token that never expires, keyed by its fingerprint.
    const old = await addLogin(
      shopDeps,
      setup,
      { shop, accessToken: "shpat_old" },
      { grantedTo: "shop-app" },
    );
    const signIn = (n: number) =>
      addLogin(
        shopDeps,
        setup,
        {
          shop,
          accessToken: `shpat_${n}`,
          refreshToken: `shprt_${n}`,
          refreshTokenExpiresAt: "2027-03-07T12:00:00.000Z",
        },
        { grantedTo: "shop-app", expiresAt: "2026-12-07T13:00:00.000Z" },
      );
    // New tokens every time, but the same login: the old one, now refreshing.
    expect(await signIn(1)).toBe(old);
    expect(await signIn(2)).toBe(old);
    const [row] = (
      await raw.query("select c.expires_at from login_credentials c where c.login_id = $1", [old])
    ).rows as { expires_at: Date }[];
    expect(row?.expires_at.toISOString()).toBe("2026-12-07T13:00:00.000Z");
    const stored = await credentialStore(conn, vault, A).withLock(old, async (s) => s.credentials);
    expect(stored).toEqual({
      shop,
      accessToken: "shpat_2",
      refreshToken: "shprt_2",
      refreshTokenExpiresAt: "2027-03-07T12:00:00.000Z",
      // No app named shop-app in the workspace, so no secret is lent.
      clientId: "shop-app",
    });
    // Another app's sign-in to the same shop is another login.
    expect(
      await addLogin(
        shopDeps,
        setup,
        { shop, accessToken: "shpat_x", refreshToken: "shprt_x" },
        { grantedTo: "other-app", expiresAt: "2026-12-07T13:00:00.000Z" },
      ),
    ).not.toBe(old);
  });

  it("connects a Shopify store by a pasted app's client ID and secret, or an older token", async () => {
    const setup = providerSetup("shopify");
    if (!setup) throw new Error("shopify must be set up");
    const shop = "org-shop.myshopify.com";
    const asked: string[] = [];
    const shopDeps: ConnectDeps = {
      ...deps,
      http: async (request) => {
        const body = await request.text();
        asked.push(new URLSearchParams(body).get("grant_type") ?? "graphql");
        if (request.url.endsWith("/admin/oauth/access_token")) {
          return Response.json({
            access_token: "cc-token",
            scope: "read_orders",
            expires_in: 86399,
          });
        }
        return Response.json({
          data: {
            shop: { name: "Org", ianaTimezone: "UTC", currencyCode: "USD", myshopifyDomain: shop },
          },
        });
      },
    };
    // Both ways in one form: the client ID and secret win when both are filled in, so a token
    // left in the closed disclosure (or put there by a password manager) never overrides them;
    // the older token is read when the main way isn't filled in.
    expect(
      readCredentials(setup, {
        shop,
        clientId: "app",
        clientSecret: "secret",
        accessToken: "shpat_left_behind",
      }),
    ).toEqual({ shop, clientId: "app", clientSecret: "secret" });
    expect(readCredentials(setup, { shop, clientId: "", accessToken: "shpat_x" })).toEqual({
      shop,
      accessToken: "shpat_x",
    });
    expect(() => readCredentials(setup, { shop, clientId: "app" })).toThrow(
      "Client secret is required.",
    );
    // A shop that isn't a domain is named before Shopify is asked.
    const bad = await addLogin(shopDeps, setup, {
      shop: "not a domain",
      clientId: "app",
      clientSecret: "secret",
    }).catch((e) => e);
    expect(bad).toBeInstanceOf(ConnectError);
    expect(bad.message).toContain("Shop domain");
    expect(asked).toEqual([]);

    const id = await addLogin(shopDeps, setup, {
      shop,
      clientId: "org-app",
      clientSecret: "org-app-secret",
    });
    expect(asked[0]).toBe("client_credentials");
    const [row] = (
      await raw.query("select expires_at from login_credentials where login_id = $1", [id])
    ).rows as { expires_at: Date }[];
    // A day from the paste, by the server's clock.
    expect(row?.expires_at.getTime()).toBeGreaterThan(Date.now() + 86_000_000);
    // The login's own secret is kept, and survives a refresh's save.
    const store = credentialStore(conn, vault, A);
    await store.withLock(id, async (stored, save) => {
      expect(stored.credentials).toEqual({
        shop,
        accessToken: "cc-token",
        clientId: "org-app",
        clientSecret: "org-app-secret",
      });
      await save({ ...stored, expiresAt: "2026-12-08T12:00:00Z" });
    });
    expect(
      await store.withLock(
        id,
        async (s) => (s.credentials as { clientSecret?: string }).clientSecret,
      ),
    ).toBe("org-app-secret");
    // Pasting the app's rotated secret updates the same login, so its connections keep working.
    expect(
      await addLogin(shopDeps, setup, { shop, clientId: "org-app", clientSecret: "rotated" }),
    ).toBe(id);
    expect(
      await store.withLock(
        id,
        async (s) => (s.credentials as { clientSecret?: string }).clientSecret,
      ),
    ).toBe("rotated");
  });

  it("trades a refresh token for an access token first, and keys the login by identity", async () => {
    const id = await addLogin(deps, oauthSetup, { refreshToken: "refresh-1" });
    expect(refreshedWith).toEqual({ refreshToken: "refresh-1", accessToken: "" });
    expect(await addLogin(deps, oauthSetup, { refreshToken: "refresh-2" })).toBe(id);
    const [row] = (
      await raw.query(
        "select identity_key, expires_at from logins l join login_credentials c on c.login_id = l.id where l.id = $1",
        [id],
      )
    ).rows as { identity_key: string; expires_at: Date }[];
    expect(row?.identity_key).toBe("user-42");
    expect(row?.expires_at.toISOString()).toBe("2099-01-01T00:00:00.000Z");
    const refused = await addLogin(deps, oauthSetup, { refreshToken: "revoked" }).catch((e) => e);
    expect(failureMessage(refused, "Fake OAuth")).toMatch(/refused these credentials/);
    expect(failureMessage(new MasterKeyError("not set"), "Fake OAuth")).toMatch(
      /BACKCAST_MASTER_KEY/,
    );
    expect(failureMessage(new ConnectionRemovingError(), "Fake OAuth")).toMatch(
      /still being deleted\. Try again in a few minutes/,
    );
    // A 401 Merchant Center sends for an unregistered Cloud project: no sign-in fixes it.
    expect(
      failureMessage(new UnregisteredProjectError("not registered"), "Google Merchant Center"),
    ).toMatch(/isn't registered with the Merchant API yet\. Register it once/);
    // A Google Cloud project with only Test access: no sign-in fixes it either.
    const testOnly = failureMessage(new CloudProjectNotApprovedError(), "Google Ads");
    expect(testOnly).toMatch(/Cloud project .* has only Test access/);
    expect(testOnly).toMatch(/Explorer, Basic or Standard access/);
    expect(testOnly).toContain(
      "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
    );
  });

  it("connects a picked account with its described zone and currency, linking the login", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: KEY });
    expect((await loginAccounts(deps, keyedSetup, loginId)).map((a) => a.id)).toEqual([
      "acct-1",
      "acct-2",
      "denied",
    ]);
    const id = await connectAccount(deps, keyedSetup, brand, loginId, "acct-1");
    expect(await connectAccount(deps, keyedSetup, brand, loginId, "acct-1")).toBe(id);
    const [found] = await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, brand));
    expect(found).toMatchObject({
      id,
      provider: "fake-keyed",
      externalAccountId: "acct-1",
      name: "Described acct-1",
      accountTimeZone: "America/Chicago",
      accountCurrency: "USD",
      logins: { linked: 1, ok: 1 },
    });
    const linked = await conn.tenant.withWorkspace(A, (tx) => linkedLogins(tx, A, id));
    expect(linked.map((l) => l.loginId)).toEqual([loginId]);
    const config = await raw.query("select config from connections where id = $1", [id]);
    expect(config.rows[0]?.config).toEqual({ accountId: "acct-1" });
  });

  it("takes the brand's reporting zone over the account's where the provider counts brand days", async () => {
    const brandDays: ProviderSetup = { ...keyedSetup, brandZone: true };
    const loginId = await addLogin(deps, brandDays, { apiKey: KEY });
    const id = await connectAccount(deps, brandDays, brand, loginId, "acct-2");
    const found = (
      await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, brand))
    ).find((c) => c.id === id);
    // The account says America/Chicago; the brand reports in UTC.
    expect(found).toMatchObject({ externalAccountId: "acct-2", accountTimeZone: "UTC" });
  });

  it("puts the brand's reporting currency in the config where the provider asks for it", async () => {
    const brandMoney: ProviderSetup = {
      ...keyedSetup,
      brandCurrency: true,
      connector: {
        ...keyedSetup.connector,
        configSchema: z.object({ accountId: z.string(), currency: z.string() }),
      },
    };
    const loginId = await addLogin(deps, brandMoney, { apiKey: KEY });
    const id = await connectAccount(deps, brandMoney, brand, loginId, "acct-2");
    const config = await raw.query("select config from connections where id = $1", [id]);
    expect(config.rows[0]?.config).toEqual({ accountId: "acct-2", currency: "USD" });
  });

  it("puts the brand's saved competitors in the config where the provider reads them, never its own domain", async () => {
    const seo: ProviderSetup = {
      ...keyedSetup,
      brandCompetitors: true,
      configFor: (a) => ({ accountId: a.id, domain: "acct-2.example" }),
      connector: {
        ...keyedSetup.connector,
        configSchema: z.object({
          accountId: z.string(),
          domain: z.string(),
          competitors: z.array(z.string()),
        }),
      },
    };
    await raw.query("update brands set seo_competitors = $1 where id = $2", [
      ["rival.example", "acct-2.example"],
      brand,
    ]);
    try {
      const loginId = await addLogin(deps, seo, { apiKey: KEY });
      const id = await connectAccount(deps, seo, brand, loginId, "acct-2");
      const config = await raw.query("select config from connections where id = $1", [id]);
      expect(config.rows[0]?.config).toEqual({
        accountId: "acct-2",
        domain: "acct-2.example",
        competitors: ["rival.example"],
      });
    } finally {
      await raw.query("update brands set seo_competitors = '{}' where id = $1", [brand]);
    }
  });

  it("saves nothing when the check fails or the login doesn't reach the account", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: KEY });
    const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
    await expect(connectAccount(deps, keyedSetup, brand, loginId, "denied")).rejects.toThrow(
      "Fake keyed said: no read scope",
    );
    await expect(connectAccount(deps, keyedSetup, brand, loginId, "acct-9")).rejects.toThrow(
      ConnectError,
    );
    expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(before);
  });

  it("saves nothing when the login is removed while the account is checked", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: KEY });
    // How many writes connecting takes; the login goes just before the last, the one that saves.
    let writes = 0;
    const counting: ConnectDeps = { ...deps, write: (fn) => ((writes += 1), deps.write(fn)) };
    await connectAccount(counting, keyedSetup, brand, loginId, "acct-2");
    await raw.query("delete from connections where external_account_id = 'acct-2'");
    let seen = 0;
    const racing: ConnectDeps = {
      ...deps,
      write: async (fn) => {
        seen += 1;
        if (seen === writes) await raw.query("delete from logins where id = $1", [loginId]);
        return deps.write(fn);
      },
    };
    const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
    await expect(connectAccount(racing, keyedSetup, brand, loginId, "acct-2")).rejects.toThrow(
      "That login was removed meanwhile",
    );
    expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(before);
  });

  it("never uses another provider's or another workspace's login", async () => {
    const keyedLogin = await addLogin(deps, keyedSetup, { apiKey: KEY });
    await expect(loginAccounts(deps, oauthSetup, keyedLogin)).rejects.toThrow(
      "That login wasn't found.",
    );
    const inB: ConnectDeps = {
      ...deps,
      workspaceId: B,
      write: (fn) => conn.tenant.withWorkspace(B, fn),
    };
    await expect(loginAccounts(inB, keyedSetup, keyedLogin)).rejects.toThrow(
      "That login wasn't found.",
    );
  });

  it("blames the connector, not the person, when a refresh returns bad credentials", async () => {
    brokenRefresh = true;
    try {
      const error = await addLogin(deps, oauthSetup, { refreshToken: "refresh-3" }).catch((e) => e);
      expect(error).not.toBeInstanceOf(ConnectError);
      expect(failureMessage(error, "Fake OAuth")).toMatch(/turned the request down/);
    } finally {
      brokenRefresh = false;
    }
  });

  it("marks a saved login that the platform now refuses as needing a sign-in", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: `${KEY}-revoked` });
    revoked = true;
    try {
      await expect(loginAccounts(deps, keyedSetup, loginId)).rejects.toThrow(ReauthRequiredError);
    } finally {
      revoked = false;
    }
    const login = await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, loginId));
    expect(login?.status).toBe("reauth_required");
    // Adding it again revives it.
    await addLogin(deps, keyedSetup, { apiKey: `${KEY}-revoked` });
    expect((await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, loginId)))?.status).toBe("ok");
  });

  describe("a named source (a spreadsheet tab)", () => {
    it("saves a login without listing accounts: there are none to list", async () => {
      const loginId = await addLogin(deps, tableSetup, { apiKey: `${KEY}-table` });
      const login = await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, loginId));
      expect(login).toMatchObject({ provider: "fake-table", label: "Fake table login" });
    });

    it("connects the named source under the name the person saw, and remaps it in place", async () => {
      const loginId = await addLogin(deps, tableSetup, { apiKey: `${KEY}-table` });
      const source = {
        id: "sheet-1!Tab",
        name: "Budget: Tab",
        config: { sheet: "s1", cols: ["a"] },
      };
      const id = await connectSource(deps, tableSetup, brand, loginId, source);
      const again = await connectSource(deps, tableSetup, brand, loginId, {
        ...source,
        config: { sheet: "s1", cols: ["a", "b"] },
      });
      expect(again).toBe(id);
      const rows = await raw.query(
        "select external_account_id, name, config, account_time_zone from connections where id = $1",
        [id],
      );
      expect(rows.rows).toEqual([
        {
          external_account_id: "sheet-1!Tab",
          name: "Budget: Tab",
          config: { sheet: "s1", cols: ["a", "b"] },
          // The brand's reporting zone: the source names none, and syncs need one.
          account_time_zone: "UTC",
        },
      ]);
      const linked = await conn.tenant.withWorkspace(A, (tx) => linkedLogins(tx, A, id));
      expect(linked.map((l) => l.loginId)).toEqual([loginId]);
      expect(await withLogin(deps, tableSetup, loginId, async (ctx) => ctx.credentials)).toEqual({
        apiKey: `${KEY}-table`,
      });
    });

    it("saves nothing for a config the connector refuses or a source its check fails", async () => {
      const loginId = await addLogin(deps, tableSetup, { apiKey: `${KEY}-table` });
      const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
      await expect(
        connectSource(deps, tableSetup, brand, loginId, { id: "x", name: "x", config: {} }),
      ).rejects.toThrow("Backcast can't read that Fake table mapping.");
      await expect(
        connectSource(deps, tableSetup, brand, loginId, {
          id: "x",
          name: "x",
          config: { sheet: "bad", cols: ["a"] },
        }),
      ).rejects.toThrow("Fake table said: no such column");
      expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(
        before,
      );
    });

    it("never reads with another workspace's login", async () => {
      const loginId = await addLogin(deps, tableSetup, { apiKey: `${KEY}-table` });
      const inB: ConnectDeps = {
        ...deps,
        workspaceId: B,
        write: (fn) => conn.tenant.withWorkspace(B, fn),
      };
      await expect(withLogin(inB, tableSetup, loginId, async () => "read")).rejects.toThrow(
        "That login wasn't found.",
      );
      await expect(
        connectSource(inB, tableSetup, brand, loginId, {
          id: "x",
          name: "x",
          config: { sheet: "s1", cols: ["a"] },
        }),
      ).rejects.toThrow("That login wasn't found.");
    });
  });

  it("saves a login that lists nothing only when its accounts can be typed", async () => {
    const typedOauth: ProviderSetup = { ...oauthSetup, typedId: { label: "ID", help: "" } };
    try {
      listing = "empty";
      await expect(addLogin(deps, oauthSetup, { refreshToken: "r-empty" })).rejects.toThrow(
        "These credentials work, but reach no Fake OAuth accounts.",
      );
      const id = await addLogin(deps, typedOauth, { refreshToken: "r-empty" });
      expect((await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, id)))?.label).toBe(
        "Fake OAuth login",
      );
      // A list the platform refuses, once it has said whose credentials these are.
      listing = "refused";
      expect(await addLogin(deps, typedOauth, { refreshToken: "r-empty" })).toBe(id);
      await expect(addLogin(deps, oauthSetup, { refreshToken: "r-empty" })).rejects.toThrow(
        AccessDeniedError,
      );
      // A Google Cloud project with only Test access reads no production account, typed or not.
      listing = "test-only project";
      const testOnly = await addLogin(deps, typedOauth, { refreshToken: "r-empty" }).catch(
        (e: unknown) => e,
      );
      expect(testOnly).toBeInstanceOf(CloudProjectNotApprovedError);
      // A sign-in that ends here goes back saying so, with Google's page, not "didn't work".
      expect(signInFailure(testOnly)).toBe("testaccess");
      expect(OAUTH_OUTCOMES.testaccess).toMatch(/only Test access.*Explorer, Basic or Standard/);
      expect(OAUTH_OUTCOMES.testaccess).toContain(
        "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
      );
      expect(signInFailure(new ConnectError("no accounts"))).toBe("noaccounts");
      expect(signInFailure(new Error("boom"))).toBe("failed");
      listing = "refused";
      // A key that names no one proves nothing until it lists something.
      await expect(addLogin(deps, keyedSetup, { apiKey: `${KEY}-unproven` })).rejects.toThrow(
        AccessDeniedError,
      );
    } finally {
      listing = "ok";
    }
  });

  it("connects every ticked account as its own connection, and one failing stops none", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: `${KEY}-many` });
    const other = randomUUID();
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(brands).values({
        workspaceId: A,
        id: other,
        name: "many",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      }),
    );
    const outcomes = await connectAccounts(deps, keyedSetup, other, loginId, [
      "acct-1",
      "denied",
      "acct-2",
      "acct-1",
      "gone",
    ]);
    expect(outcomes.map((o) => [o.accountId, "connectionId" in o])).toEqual([
      ["acct-1", true],
      ["denied", false],
      ["acct-2", true],
      ["gone", false],
    ]);
    const failed = outcomes.filter((o) => "error" in o);
    expect(failed.map((o) => ("error" in o ? failureMessage(o.error, "Fake keyed") : ""))).toEqual([
      "Fake keyed said: no read scope",
      "This login doesn't reach that account any more.",
    ]);
    const saved = await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, other));
    expect(saved.map((c) => [c.externalAccountId, c.name, c.logins.linked]).sort()).toEqual([
      ["acct-1", "Described acct-1", 1],
      ["acct-2", "Described acct-2", 1],
    ]);
    await expect(connectAccounts(deps, keyedSetup, other, loginId, [])).rejects.toThrow(
      ConnectError,
    );
    const tooMany = Array.from({ length: MAX_ACCOUNTS + 1 }, (_, i) => `acct-${i}`);
    await expect(connectAccounts(deps, keyedSetup, other, loginId, tooMany)).rejects.toThrow(
      `at most ${MAX_ACCOUNTS}`,
    );
  });

  it("connects a typed ID the list leaves out, once the connector's account check passes", async () => {
    const loginId = await addLogin(deps, keyedSetup, { apiKey: `${KEY}-typed` });
    expect(typedAccountId(keyedSetup, " id:unlisted ")).toBe("unlisted");
    expect(() => typedAccountId(keyedSetup, "  ")).toThrow("Account ID is required.");
    expect(() => typedAccountId(oauthSetup, "acct-2")).toThrow("can't be typed in");
    const typed = (ids: string[]) =>
      connectAccounts(deps, keyedSetup, brand, loginId, ids, { typed: true });
    const [ok] = await typed(["unlisted"]);
    expect(ok).toMatchObject({ accountId: "unlisted", name: "Described unlisted" });
    const [found] = (
      await conn.tenant.withWorkspace(A, (tx) => listBrandConnections(tx, brand))
    ).filter((c) => c.externalAccountId === "unlisted");
    expect(found).toMatchObject({ accountTimeZone: "America/Chicago", accountCurrency: "USD" });
    const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
    const [missing] = await typed(["nowhere"]);
    expect(missing && "error" in missing && missing.error).toBeInstanceOf(AccessDeniedError);
    const [malformed] = await typed(["Not An ID"]);
    expect(malformed && "error" in malformed && failureMessage(malformed.error, "x")).toBe(
      "That isn't a Fake keyed account id. Lower case.",
    );
    const [refused] = await typed(["denied"]);
    expect(refused && "error" in refused && failureMessage(refused.error, "x")).toBe(
      "Fake keyed said: no read scope",
    );
    expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(before);
    // Typed another way, the account is saved as the platform names it: no second connection.
    const [alias] = await typed(["alias-1"]);
    expect(alias).toMatchObject({ accountId: "alias-1", name: "Described acct-1" });
    // One account refused in words that blame the login doesn't mark the login dead.
    const [blamed] = await typed(["unauthorized"]);
    expect(blamed && "error" in blamed && blamed.error).toBeInstanceOf(ReauthRequiredError);
    expect((await conn.tenant.withWorkspace(A, (tx) => getLogin(tx, loginId)))?.status).toBe("ok");
    const accounts = await raw.query(
      "select external_account_id from connections where brand_id = $1 and external_account_id like 'alias%'",
      [brand],
    );
    expect(accounts.rows).toEqual([]);
  });

  it("never connects through another workspace's login", async () => {
    const keyedLogin = await addLogin(deps, keyedSetup, { apiKey: KEY });
    const inB: ConnectDeps = {
      ...deps,
      workspaceId: B,
      write: (fn) => conn.tenant.withWorkspace(B, fn),
    };
    for (const typed of [false, true]) {
      await expect(
        connectAccounts(inB, keyedSetup, brand, keyedLogin, ["acct-1"], { typed }),
      ).rejects.toThrow("That login wasn't found.");
    }
  });
});
