import {
  discoverAccounts,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { TEST_PSEUDONYM_KEY, testContext } from "@backcast/connectors-sdk/testing";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { credentialsSchema, EXCHANGE_OFFLINE_TOKEN, graphql, refreshToken } from "../src/client.ts";
import { attributionOf, landingPathOf, referringHostOf } from "../src/attribution.ts";
import { productOf } from "../src/sales.ts";
import {
  connector,
  expiringToken,
  ShopifyClientCredentialsError,
  ShopifyGrantGoneError,
  orderRowOf,
  type OrderRow,
  ordersSearch,
  type SaleRow,
  shopifyHttpError,
} from "../src/index.ts";
import oauth from "./fixtures/oauth.json";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const all = recordings as BodyRecording[];
const shop = "demo-shop.myshopify.com";
const credentials = { shop, accessToken: "demo-shop-token" };
const window = { from: "2026-10-09", to: "2026-12-07" };

function context(http: (req: Request) => Promise<Response>, config = { shop }) {
  return testContext({ config, credentials, http, accountTimeZone: "America/Denver" });
}

function only<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing fixture");
  return value;
}

const sales = only(connector.streams[0]);

async function read(http = replay(all).http) {
  const { rows } = await sales.read(context(http), { window, mode: "incremental", state: null });
  return rows as unknown as SaleRow[];
}

const gql = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** A fixture customer's pseudonym under the test context's fixed key (ADR 0034). */
const keyOf = (n: number) =>
  createHmac("sha256", TEST_PSEUDONYM_KEY).update(`gid://shopify/Customer/${n}`).digest("hex");

/** The recordings with the Scopes answer granting only these scopes. */
const scopedTo = (handles: string[], recorded = all) =>
  recorded.map((r) =>
    r.bodyIncludes?.includes("query Scopes")
      ? {
          ...r,
          body: {
            data: {
              currentAppInstallation: { accessScopes: handles.map((handle) => ({ handle })) },
            },
          },
        }
      : r,
  );

/** The recordings as Shopify answers a query that doesn't ask for the customer. */
const withoutCustomers = (recorded = all) =>
  JSON.parse(
    JSON.stringify(recorded, (k, v: unknown) => (k === "customer" ? undefined : v)),
  ) as BodyRecording[];

describe("orders search", () => {
  it("finds orders created by the window's end and touched since its start, a day wide each side", () => {
    expect(ordersSearch({ from: "2026-11-08", to: "2026-12-07" })).toBe(
      "updated_at:>='2026-11-07T00:00:00Z' AND created_at:<='2026-12-08T23:59:59Z'",
    );
  });
});

describe("sales", () => {
  it("lands every sale with exact amounts, dated in the shop's zone", async () => {
    const rows = await read();
    expect(rows.find((r) => r.saleId === "gid://shopify/Sale/9000000001")).toEqual({
      date: "2026-12-05",
      saleId: "gid://shopify/Sale/9000000001",
      orderId: "gid://shopify/Order/5000000001",
      happenedAt: "2026-12-06T05:30:00.000Z",
      actionType: "ORDER",
      lineType: "PRODUCT",
      quantity: 2,
      totalAmount: "59.40",
      totalDiscountBeforeTaxes: "6.00",
      totalTax: "5.40",
      test: false,
      currency: "USD",
      countryCode: "US",
      regionCode: "CA",
      region: "California",
      customerOrderIndex: 1,
      customerType: "new",
      salesChannel: "Online Store",
      discountCode: "WELCOME10",
      // The path only: the query string carried an email address.
      landingPath: "/products/trail-runner",
      referringHost: "www.google.com",
      visitSource: "google",
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "Fall Shoes",
      utmContent: null,
      utmTerm: "trail runner",
      // The customer's pseudonym, never their id.
      customerKey: keyOf(7000000001),
      productId: "8000000001",
      productTitle: "Trail Runner",
      variantTitle: "Blue / 9",
      vendor: "Northpeak",
      sku: "TR-BLU-9",
      productType: "Shoes",
    });
    expect(rows.find((r) => r.lineType === "SHIPPING")?.quantity).toBeNull();
  });

  it("lands each product line's product, and none on lines that aren't products", async () => {
    const rows = await read();
    const by = (id: string) => rows.find((r) => r.saleId === `gid://shopify/Sale/${id}`);
    // No SKU and an empty type are null, not empty text.
    expect(by("9000000003")).toMatchObject({
      productId: "8000000002",
      productTitle: "Wool Socks",
      variantTitle: null,
      sku: null,
      productType: null,
    });
    // A returned line names the product it took back.
    expect(by("9000000005")).toMatchObject({ actionType: "RETURN", productTitle: "Trail Runner" });
    const shipping = rows.filter((r) => r.lineType === "SHIPPING");
    expect(shipping.length).toBeGreaterThan(0);
    for (const r of shipping) {
      expect([r.productId, r.productTitle, r.vendor, r.sku, r.productType]).toEqual([
        null,
        null,
        null,
        null,
        null,
      ]);
    }
  });

  it("asks for a product's id and type only where the shop granted read_products", async () => {
    const asked = async (handles: string[]) => {
      const scoped = all.map((r) =>
        r.bodyIncludes?.includes("query Scopes")
          ? {
              ...r,
              body: {
                data: {
                  currentAppInstallation: { accessScopes: handles.map((handle) => ({ handle })) },
                },
              },
            }
          : r,
      );
      const r = replay(scoped);
      await read(r.http);
      return r.requests.filter((q) => q.body.includes("query Orders")).map((q) => q.body);
    };
    const withProducts = await asked(["read_orders", "read_all_orders", "read_products"]);
    expect(withProducts.length).toBeGreaterThan(0);
    for (const body of withProducts) expect(body).toContain("product { id productType }");
    // Without it the line item's own fields still come, under read_orders alone.
    for (const body of await asked(["read_orders", "read_all_orders"])) {
      expect(body).toContain("lineItem { title variantTitle vendor sku }");
      expect(body).not.toContain("productType");
    }
  });

  it("reads a deleted product's line by its title alone", () => {
    expect(
      productOf({ title: " Gift Wrap ", vendor: "Demo Shop", sku: "", product: null }),
    ).toEqual({
      productId: null,
      productTitle: "Gift Wrap",
      variantTitle: null,
      vendor: "Demo Shop",
      sku: null,
      productType: null,
    });
    expect(productOf(null).productTitle).toBeNull();
  });

  it("returns every sale of a changed order, the original sale weeks before the window too", async () => {
    const rows = (await read()).filter((r) => r.orderId === "gid://shopify/Order/5000000003");
    expect(rows.map((r) => [r.date, r.actionType, r.lineType, r.totalAmount])).toEqual([
      ["2026-10-20", "ORDER", "PRODUCT", "90.00"],
      ["2026-12-01", "RETURN", "PRODUCT", "-32.40"],
      ["2026-12-01", "RETURN", "SHIPPING", "-5.00"],
    ]);
  });

  it("lands test orders marked as tests, for the warehouse to leave out", async () => {
    const rows = await read();
    expect(rows.find((r) => r.orderId === "gid://shopify/Order/5000000002")?.test).toBe(true);
  });

  it("keeps one copy of an order that shows up on two pages", async () => {
    const first = only(all[0]);
    const twice: BodyRecording[] = [
      first,
      {
        ...only(all[1]),
        body: {
          data: {
            orders: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: (
                first.body as { data: { orders: { nodes: unknown[] } } }
              ).data.orders.nodes.slice(0, 1),
            },
          },
        },
      },
      only(all.find((r) => r.bodyIncludes?.includes("query Scopes"))),
    ];
    const rows = await read(replay(twice).http);
    const ids = rows.map((r) => r.saleId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("refuses a config whose shop isn't the token's", async () => {
    const error = await sales
      .read(context(replay(all).http, { shop: "other-shop.myshopify.com" }), {
        window,
        mode: "incremental",
        state: null,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentError);
  });

  it("won't backfill past 60 days without read_all_orders, rather than load nothing", async () => {
    const limited = all.map((r) =>
      r.bodyIncludes?.includes("query Scopes")
        ? {
            ...r,
            body: {
              data: { currentAppInstallation: { accessScopes: [{ handle: "read_orders" }] } },
            },
          }
        : r,
    );
    const error = await sales
      .read(context(replay(limited).http), {
        window: { from: "2025-01-01", to: "2025-01-30" },
        mode: "backfill",
        state: null,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
  });
});

describe("GraphQL", () => {
  const ctx = (http: (req: Request) => Promise<Response>) => context(http);

  it("sends the token in Shopify's header and reports the cost bucket", async () => {
    const server = replay(all);
    const c = ctx(server.http);
    await graphql(c, shop, "2026-10", "query Shop { shop { name } }");
    expect(server.requests[0]?.headers.get("x-shopify-access-token")).toBe("demo-shop-token");
    expect(server.requests[0]?.url).not.toContain("demo-shop-token");
    expect(c.usage[0]?.scope).toBe("account");
    expect(c.usage[0]?.usedPercent).toBeCloseTo(0.05, 5);
  });

  it("waits out a short THROTTLED refill and tries again", async () => {
    let calls = 0;
    const http = async () => {
      calls += 1;
      return calls === 1
        ? gql({
            errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
            extensions: {
              cost: {
                requestedQueryCost: 300,
                throttleStatus: {
                  maximumAvailable: 2000,
                  currentlyAvailable: 100,
                  restoreRate: 100,
                },
              },
            },
          })
        : gql({ data: { shop: { name: "Demo Shop" } } });
    };
    const waits: number[] = [];
    const data = await graphql(ctx(http), shop, "2026-10", "query", {}, async (ms) => {
      waits.push(ms);
    });
    expect(data).toEqual({ shop: { name: "Demo Shop" } });
    expect(waits).toEqual([2000]);
  });

  it("hands a long throttle back to the runner", async () => {
    const http = async () =>
      gql({
        errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
        extensions: {
          cost: {
            requestedQueryCost: 1000,
            throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 10 },
          },
        },
      });
    const error = await graphql(ctx(http), shop, "2026-10", "query", {}, async () => {}).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBe(100);
  });

  it("sorts HTTP and GraphQL failures", async () => {
    expect(shopifyHttpError(401, null)).toBeInstanceOf(ReauthRequiredError);
    expect(shopifyHttpError(403, null)).toBeInstanceOf(ReauthRequiredError);
    expect(shopifyHttpError(402, null)).toBeInstanceOf(PermanentError);
    expect(shopifyHttpError(404, null)).toBeInstanceOf(PermanentError);
    expect(shopifyHttpError(503, null)).toBeInstanceOf(TransientError);
    const limited = shopifyHttpError(429, "2");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(2);
    const denied = await graphql(
      ctx(async () =>
        gql({ errors: [{ message: "Access denied", extensions: { code: "ACCESS_DENIED" } }] }),
      ),
      shop,
      "2026-10",
      "query",
    ).catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(ReauthRequiredError);
  });
});

describe("logins and accounts", () => {
  it("lists the one shop the token reaches, with its zone and currency", async () => {
    const { logs, ...c } = testContext({ config: null, credentials, http: replay(all).http });
    const { accounts } = await discoverAccounts(connector, Object.assign(c, { logs }));
    expect(accounts).toEqual([
      { id: shop, name: "Demo Shop", timeZone: "America/Denver", currency: "USD" },
    ]);
  });

  it("check needs read_orders and read_all_orders", async () => {
    const withScopes = (handles: string[]) =>
      all.map((r) =>
        r.bodyIncludes?.includes("query Scopes")
          ? {
              ...r,
              body: {
                data: {
                  currentAppInstallation: { accessScopes: handles.map((handle) => ({ handle })) },
                },
              },
            }
          : r,
      );
    expect((await connector.check(context(replay(withScopes([])).http))).ok).toBe(false);
    // Without read_all_orders a return on an older order would never be seen.
    const recentOnly = await connector.check(context(replay(withScopes(["read_orders"])).http));
    expect(recentOnly).toEqual({
      ok: false,
      reason: "The Shopify token needs the read_all_orders scope",
    });
    expect((await connector.check(context(replay(all).http))).ok).toBe(true);
  });

  it("asks for a reconnect when the refresh answer can't be read", async () => {
    const refresh = connector.refresh;
    if (!refresh) throw new Error("shopify must refresh");
    const error = await refresh({
      loginId: "login_test",
      credentials: {
        ...credentials,
        refreshToken: "demo-refresh-token",
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
      },
      http: async () => new Response(JSON.stringify({ access_token: "x" }), { status: 200 }),
      log: () => {},
      signal: new AbortController().signal,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
  });

  it("refreshes an expiring token and keeps the rotated refresh token", async () => {
    const refresh = connector.refresh;
    if (!refresh) throw new Error("shopify must refresh");
    const server = replay(all);
    const result = await refresh({
      loginId: "login_test",
      credentials: {
        ...credentials,
        refreshToken: "demo-refresh-token",
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
      },
      http: server.http,
      log: () => {},
      signal: new AbortController().signal,
    });
    expect(result.credentials).toMatchObject({
      accessToken: "demo-access-token-new",
      refreshToken: "demo-refresh-token-new",
    });
    // Form-encoded, as Shopify's token endpoint documents it.
    expect(server.requests[0]?.headers.get("content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(Object.fromEntries(new URLSearchParams(server.requests[0]?.body))).toEqual({
      client_id: "demo-client-id",
      client_secret: "demo-client-secret",
      grant_type: "refresh_token",
      refresh_token: "demo-refresh-token",
    });
  });

  it("asks for a reconnect when a non-expiring token is refused, as there's nothing to refresh", async () => {
    const refresh = connector.refresh;
    if (!refresh) throw new Error("shopify must refresh");
    const error = await refresh({
      loginId: "login_test",
      credentials,
      http: replay(all).http,
      log: () => {},
      signal: new AbortController().signal,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
  });
});

describe("expiring offline tokens", () => {
  const tokens = oauth as BodyRecording[];
  const NOW = Date.parse("2026-12-10T12:00:00Z");
  const app = { clientId: "demo-client-id", clientSecret: "demo-client-secret" };
  const refresh = (creds: Record<string, string>, http = replay(tokens).http) =>
    refreshToken(
      {
        credentials: credentialsSchema.parse({ shop, accessToken: "demo-access-1", ...creds }),
        http,
        signal: new AbortController().signal,
      },
      () => NOW,
    );

  it("reads Shopify's answer into tokens and expiry instants", () => {
    expect(
      expiringToken(
        {
          access_token: "a",
          expires_in: 3600,
          refresh_token: "r",
          refresh_token_expires_in: 7776000,
          scope: "read_orders",
        },
        NOW,
      ),
    ).toEqual({
      accessToken: "a",
      refreshToken: "r",
      expiresAt: "2026-12-10T13:00:00.000Z",
      refreshTokenExpiresAt: "2027-03-10T12:00:00.000Z",
    });
    // A non-expiring answer has no refresh token: not an expiring token.
    expect(expiringToken({ access_token: "a", scope: "read_orders" }, NOW)).toBeNull();
  });

  it("rotates the refresh token on every refresh, each time from the newest", async () => {
    const server = replay(tokens);
    const first = await refresh({ refreshToken: "demo-refresh-1", ...app }, server.http);
    expect(first).toEqual({
      credentials: {
        shop,
        accessToken: "demo-access-2",
        refreshToken: "demo-refresh-2",
        refreshTokenExpiresAt: "2027-03-10T12:00:00.000Z",
        ...app,
      },
      expiresAt: "2026-12-10T13:00:00.000Z",
    });
    const second = await refreshToken(
      { credentials: first.credentials, http: server.http, signal: new AbortController().signal },
      () => NOW,
    );
    expect(second.credentials.refreshToken).toBe("demo-refresh-3");
    expect(second.credentials.refreshTokenExpiresAt).toBe("2027-03-10T11:00:00.000Z");
    expect(server.requests.map((r) => new URLSearchParams(r.body).get("refresh_token"))).toEqual([
      "demo-refresh-1",
      "demo-refresh-2",
    ]);
  });

  it("says the grant is gone when Shopify refuses the refresh token", async () => {
    const error = await refresh({ refreshToken: "demo-refresh-revoked", ...app }).catch((e) => e);
    expect(error).toBeInstanceOf(ShopifyGrantGoneError);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(error.message).not.toContain("demo-");
  });

  it("asks for a sign-in, without asking Shopify, once the refresh token is 90 days old", async () => {
    const server = replay(tokens);
    const error = await refresh(
      {
        refreshToken: "demo-refresh-1",
        refreshTokenExpiresAt: "2026-12-10T11:59:59Z",
        ...app,
      },
      server.http,
    ).catch((e) => e);
    expect(error).toBeInstanceOf(ShopifyGrantGoneError);
    expect(server.requests).toHaveLength(0);
  });

  it("asks for a sign-in, but doesn't call the grant gone, for other refusals", async () => {
    const wrongApp = await refresh({ refreshToken: "demo-refresh-wrong-app", ...app }).catch(
      (e) => e,
    );
    expect(wrongApp).toBeInstanceOf(ReauthRequiredError);
    expect(wrongApp).not.toBeInstanceOf(ShopifyGrantGoneError);
    // No secret: the workspace's app was removed. Nothing is sent.
    const server = replay(tokens);
    const noSecret = await refresh(
      { refreshToken: "demo-refresh-1", clientId: app.clientId },
      server.http,
    ).catch((e) => e);
    expect(noSecret).toBeInstanceOf(ReauthRequiredError);
    expect(noSecret).not.toBeInstanceOf(ShopifyGrantGoneError);
    expect(server.requests).toHaveLength(0);
  });

  /** As the credential store opens a non-expiring sign-in: parsed credentials, plus its mark. */
  const marked = (accessToken: string) => ({
    ...credentialsSchema.parse({ shop, accessToken, ...app }),
    [EXCHANGE_OFFLINE_TOKEN]: true,
  });

  it("exchanges a non-expiring sign-in token for an expiring pair", async () => {
    const server = replay(tokens);
    const credentials = marked("demo-offline-token");
    const result = await refreshToken(
      { credentials, http: server.http, signal: new AbortController().signal },
      () => NOW,
    );
    expect(result).toEqual({
      credentials: {
        shop,
        accessToken: "demo-access-exchanged",
        refreshToken: "demo-refresh-exchanged",
        refreshTokenExpiresAt: "2027-03-10T12:00:00.000Z",
        ...app,
      },
      expiresAt: "2026-12-10T13:00:00.000Z",
    });
    expect(result.credentials).not.toHaveProperty(EXCHANGE_OFFLINE_TOKEN);
    // Colons in the grant URNs are percent-encoded; the decoded form is what Shopify documents.
    expect(Object.fromEntries(new URLSearchParams(server.requests[0]?.body))).toEqual({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: "demo-offline-token",
      subject_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
      requested_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
      expiring: "1",
    });
  });

  it("keeps a working token Shopify won't exchange, and retries an outage or a lost answer", async () => {
    // A refusal isn't a dead token: it's kept, with when it was refused, and stays in use.
    const refused = await refreshToken(
      {
        credentials: marked("demo-offline-refused"),
        http: replay(tokens).http,
        signal: new AbortController().signal,
      },
      () => NOW,
    );
    expect(refused).toEqual({
      credentials: {
        shop,
        accessToken: "demo-offline-refused",
        clientId: app.clientId,
        offlineExchangeRefusedAt: new Date(NOW).toISOString(),
        clientSecret: app.clientSecret,
      },
      expiresAt: null,
    });
    expect(credentialsSchema.safeParse(refused.credentials).success).toBe(true);
    const outage = await refreshToken(
      {
        credentials: marked("demo-offline-outage"),
        http: replay(tokens).http,
        signal: new AbortController().signal,
      },
      () => NOW,
    ).catch((e: unknown) => e);
    expect(outage).toBeInstanceOf(TransientError);
    const garbled = await refreshToken(
      {
        credentials: marked("demo-offline-garbled"),
        http: replay(tokens).http,
        signal: new AbortController().signal,
      },
      () => NOW,
    ).catch((e: unknown) => e);
    expect(garbled).toBeInstanceOf(TransientError);
  });

  it("keeps a pasted app on the client credentials grant once it already has an access token", async () => {
    const server = replay(tokens);
    const result = await refresh(
      { clientId: "demo-org-app", clientSecret: "demo-org-secret" },
      server.http,
    );
    expect(result.credentials).toMatchObject({ accessToken: "demo-cc-access" });
    expect(result.credentials.refreshToken).toBeUndefined();
    expect(Object.fromEntries(new URLSearchParams(server.requests[0]?.body))).toEqual({
      client_id: "demo-org-app",
      client_secret: "demo-org-secret",
      grant_type: "client_credentials",
    });
  });

  it("gets a 24-hour token from a pasted app's client ID and secret", async () => {
    const server = replay(tokens);
    // As the core hands over a paste: unparsed, with no access token yet.
    const pasted = await connector.refresh?.({
      loginId: "new",
      credentials: {
        shop,
        accessToken: "",
        clientId: "demo-org-app",
        clientSecret: "demo-org-secret",
      },
      http: server.http,
      log: () => {},
      signal: new AbortController().signal,
    });
    expect(pasted?.credentials).toEqual({
      shop,
      accessToken: "demo-cc-access",
      clientId: "demo-org-app",
      clientSecret: "demo-org-secret",
    });
    const lasts = Date.parse(pasted?.expiresAt ?? "") - Date.now();
    expect(lasts).toBeGreaterThan(86_000_000);
    expect(lasts).toBeLessThanOrEqual(86_399_000);
    expect(Object.fromEntries(new URLSearchParams(server.requests.at(-1)?.body))).toEqual({
      client_id: "demo-org-app",
      client_secret: "demo-org-secret",
      grant_type: "client_credentials",
    });
  });

  it("names Shopify's same-organization rule when it won't grant client credentials", async () => {
    const error = await refreshToken(
      {
        credentials: credentialsSchema.parse({
          shop,
          accessToken: "x",
          clientId: "demo-other-org-app",
          clientSecret: "demo-org-secret",
        }),
        http: replay(tokens).http,
        signal: new AbortController().signal,
      },
      () => NOW,
    ).catch((e) => e);
    expect(error).toBeInstanceOf(ShopifyClientCredentialsError);
    expect(error).not.toBeInstanceOf(ShopifyGrantGoneError);
    expect(error.message).not.toContain("demo-org-secret");
  });

  it("tries again after an outage, which spends no refresh token", async () => {
    const error = await refresh({ refreshToken: "demo-refresh-outage", ...app }).catch((e) => e);
    expect(error).toBeInstanceOf(TransientError);
  });
});

describe("orders", () => {
  const orders = only(connector.streams.find((s) => s.name === "orders"));

  async function readOrders(http = replay(all).http) {
    const { rows } = await orders.read(context(http), { window, mode: "incremental", state: null });
    return rows as unknown as OrderRow[];
  }

  it("lands one row per order, dated in the shop's zone, the latest copy winning", async () => {
    const rows = await readOrders();
    expect(rows.map((r) => r.orderId)).toEqual([
      "gid://shopify/Order/6000000001",
      "gid://shopify/Order/6000000002",
      "gid://shopify/Order/6000000003",
      "gid://shopify/Order/6000000004",
    ]);
    const [first, canceled, test, guest] = rows;
    // Placed at 01:30 UTC on the 2nd, which is still the 1st in Denver; canceled on page two.
    expect(first).toMatchObject({
      date: "2026-11-01",
      cancelledAt: "2026-12-01T10:00:00.000Z",
      sourceName: "web",
      currency: "USD",
    });
    expect(canceled).toMatchObject({ cancelledAt: "2026-11-06T09:15:00.000Z", sourceName: "pos" });
    expect(test?.test).toBe(true);
    expect(guest?.sourceName).toBeNull();
  });

  it("lands each customer as their pseudonym, never their id, and a guest as none", async () => {
    const rows = await readOrders();
    const by = (n: string) => rows.find((r) => r.orderId === `gid://shopify/Order/600000000${n}`);
    expect(by("1")?.customerKey).toBe(keyOf(7000000001));
    expect(by("2")?.customerKey).toBe(keyOf(7000000002));
    // A guest checkout has no customer; an order Shopify sent without one, likewise.
    expect(by("3")?.customerKey).toBeNull();
    expect(by("4")?.customerKey).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("Customer/");
    // Sales carry their order's key; a test order's carry none, though Shopify names a customer.
    const sold = await read();
    const keysOf = (n: string) =>
      new Set(sold.filter((r) => r.orderId.endsWith(n)).map((r) => r.customerKey));
    expect(keysOf("5000000001")).toEqual(new Set([keyOf(7000000001)]));
    expect(keysOf("5000000002")).toEqual(new Set([null]));
    expect(JSON.stringify(sold)).not.toContain("Customer/");
  });

  it("asks for the customer only where the shop granted read_customers", async () => {
    const r = replay(withoutCustomers(scopedTo(["read_orders", "read_all_orders"])));
    const rows = await readOrders(r.http);
    for (const row of rows) expect(row.customerKey).toBeNull();
    for (const q of r.requests) expect(q.body).not.toMatch(/\bcustomer\s*\{/);
    const s = replay(withoutCustomers(scopedTo(["read_orders", "read_all_orders"])));
    for (const row of await read(s.http)) expect(row.customerKey).toBeNull();
    for (const q of s.requests) expect(q.body).not.toMatch(/\bcustomer\s*\{/);
  });

  it("loads orders without a customer key when the shop won't share level 1 data", async () => {
    // Shopify refuses any query asking for the customer; addresses go first, then the customer.
    const denied = (includes: string): BodyRecording => ({
      method: "POST",
      url: `https://${shop}/admin/api/2026-10/graphql.json`,
      bodyIncludes: [includes],
      body: {
        errors: [
          {
            message: "This app is not approved to access the Customer object.",
            extensions: { code: "ACCESS_DENIED" },
          },
        ],
      },
    });
    const bare = withoutCustomers(
      JSON.parse(
        JSON.stringify(all, (k, v: unknown) =>
          k === "shippingAddress" || k === "billingAddress" ? undefined : v,
        ),
      ) as BodyRecording[],
    );
    const r = replay([denied("customer { id }"), ...bare]);
    const ctx = context(r.http);
    const { rows } = await orders.read(ctx, { window, mode: "incremental", state: null });
    expect(rows).toHaveLength(4);
    for (const row of rows as unknown as OrderRow[]) {
      expect(row.customerKey).toBeNull();
      expect(row.countryCode).toBeNull();
    }
    expect(ctx.logs.map((l) => l.message)).toEqual(
      expect.arrayContaining([
        "shopify refused order addresses; loading orders without a place",
        "shopify refused order customers; loading orders without a customer key",
      ]),
    );
    // Two refusals, then every page without either.
    expect(r.requests.filter((q) => q.body.includes("customer { id }"))).toHaveLength(2);
  });

  it("keeps the customer when only addresses are refused", async () => {
    const denied: BodyRecording = {
      method: "POST",
      url: `https://${shop}/admin/api/2026-10/graphql.json`,
      bodyIncludes: ["shippingAddress"],
      body: { errors: [{ message: "Not approved.", extensions: { code: "ACCESS_DENIED" } }] },
    };
    const r = replay([denied, ...all]);
    const ctx = context(r.http);
    const { rows } = await orders.read(ctx, { window, mode: "incremental", state: null });
    const first = (rows as unknown as OrderRow[]).find((o) => o.orderId.endsWith("6000000001"));
    expect(first?.customerKey).toBe(keyOf(7000000001));
    expect(ctx.logs.map((l) => l.message)).not.toContain(
      "shopify refused order customers; loading orders without a customer key",
    );
  });

  it("gives the same customer another key in another workspace", async () => {
    const http = replay(all).http;
    const elsewhere = testContext({
      config: { shop },
      credentials,
      http,
      accountTimeZone: "America/Denver",
      pseudonymKey: "another workspace",
    });
    const { rows } = await orders.read(elsewhere, { window, mode: "incremental", state: null });
    const first = (rows as unknown as OrderRow[]).find((o) => o.orderId.endsWith("6000000001"));
    expect(first?.customerKey).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.customerKey).not.toBe(keyOf(7000000001));
  });

  it("won't backfill orders past 60 days without read_all_orders", async () => {
    const limited = all.map((r) =>
      r.bodyIncludes?.includes("query Scopes")
        ? {
            ...r,
            body: {
              data: { currentAppInstallation: { accessScopes: [{ handle: "read_orders" }] } },
            },
          }
        : r,
    );
    const error = await orders
      .read(context(replay(limited).http), {
        window: { from: "2025-01-01", to: "2025-01-30" },
        mode: "backfill",
        state: null,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
  });

  it("names an order it can't land, rather than dropping it", () => {
    const bad = {
      id: "gid://shopify/Order/9",
      test: false,
      processedAt: "2026-11-02T01:30:00Z",
      cancelledAt: null,
      sourceName: "web",
      currencyCode: "dollars",
    };
    expect(() => orderRowOf(bad, "America/Denver", (v) => v)).toThrow(
      /Shopify order gid:\/\/shopify\/Order\/9 has fields we can't read: currency/,
    );
    expect(() => orderRowOf(bad, "America/Denver", (v) => v)).toThrow(PermanentError);
  });

  it("keeps each order's state and country: shipping first, else billing, else none", async () => {
    const places = (await readOrders()).map((r) => [r.countryCode, r.regionCode, r.region]);
    expect(places).toEqual([
      ["US", "CO", "Colorado"],
      ["US", "CO", "Colorado"],
      ["GB", null, null],
      [null, null, null],
    ]);
  });

  it("asks for nothing of an address but its country and province", async () => {
    const r = replay(all);
    await readOrders(r.http);
    await read(r.http);
    expect(r.requests.some((q) => q.body.includes("query Orders"))).toBe(true);
    for (const { body } of r.requests) {
      if (!body.includes("query Orders") && !body.includes("query OrderRows")) continue;
      // The sales channel is an app's name, not a person's.
      const query = (JSON.parse(body) as { query: string }).query.replace("app { name }", "");
      const fields = [...query.matchAll(/(?:shipping|billing)Address \{ ([^}]*) \}/g)];
      expect(fields.map((m) => m[1]?.trim())).toEqual([
        "countryCodeV2 provinceCode province",
        "countryCodeV2 provinceCode province",
      ]);
      for (const finer of ["city", "zip", "address1", "address2", "phone", "name", "latitude"]) {
        expect(query).not.toMatch(new RegExp(`\\b${finer}\\b`));
      }
    }
  });

  it("loads orders without a place when the shop won't share addresses", async () => {
    const denied: BodyRecording = {
      method: "POST",
      url: `https://${shop}/admin/api/2026-10/graphql.json`,
      bodyIncludes: ["shippingAddress"],
      body: {
        errors: [
          {
            message: "This app is not approved to access the MailingAddress object.",
            extensions: { code: "ACCESS_DENIED" },
          },
        ],
      },
    };
    // Without the fields, Shopify's answers carry no address.
    const bare = JSON.parse(
      JSON.stringify(all, (k, v: unknown) =>
        k === "shippingAddress" || k === "billingAddress" ? undefined : v,
      ),
    ) as BodyRecording[];
    const r = replay([denied, ...bare]);
    const ctx = context(r.http);
    const { rows } = await orders.read(ctx, { window, mode: "incremental", state: null });
    expect(rows).toHaveLength(4);
    for (const row of rows as unknown as OrderRow[]) expect(row.countryCode).toBeNull();
    // One refusal, then every page without addresses.
    expect(r.requests.filter((q) => q.body.includes("shippingAddress"))).toHaveLength(1);
    expect(ctx.logs.map((l) => l.message)).toContain(
      "shopify refused order addresses; loading orders without a place",
    );
    // Sales the same way.
    const s = replay([denied, ...bare]);
    const saleRowsRead = await read(s.http);
    expect(saleRowsRead.length).toBeGreaterThan(0);
    for (const row of saleRowsRead) expect(row.countryCode).toBeNull();
    expect(s.requests.filter((q) => q.body.includes("shippingAddress"))).toHaveLength(1);
  });

  it("still fails the run when Shopify refuses the token itself", async () => {
    const refused = async () => new Response("", { status: 401 });
    const ctx = context(refused);
    const error = await orders
      .read(ctx, { window, mode: "incremental", state: null })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(ctx.logs.map((l) => l.message)).not.toContain(
      "shopify refused order addresses; loading orders without a place",
    );
  });

  it("gives every sale its order's place", async () => {
    const rows = await read();
    const returned = rows.filter((r) => r.orderId === "gid://shopify/Order/5000000003");
    expect(new Set(returned.map((r) => `${r.countryCode}/${r.regionCode}/${r.region}`))).toEqual(
      new Set(["CA/ON/Ontario"]),
    );
  });

  it("asks only for order fields, a page of 100 at a time, and of the customer only the id", async () => {
    const r = replay(all);
    await readOrders(r.http);
    const bodies = r.requests.map((q) => q.body).filter((b) => b.includes("query OrderRows"));
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body).toContain("orders(first: 100");
      expect(body).not.toContain("agreements");
      expect(body.match(/\bcustomer\s*\{[^}]*\}/g)).toEqual(["customer { id }"]);
    }
  });

  it("lands each order's customer type, channel, code and last visit", async () => {
    const rows = await readOrders();
    const by = (n: string) => rows.find((r) => r.orderId === `gid://shopify/Order/600000000${n}`);
    expect(by("1")).toMatchObject({
      customerOrderIndex: 1,
      customerType: "new",
      salesChannel: "Online Store",
      discountCode: "WELCOME10",
      landingPath: "/products/trail-runner",
      referringHost: "www.google.com",
      utmCampaign: "Fall Shoes",
    });
    // A third order, landing on an account reset link: only "/account" is kept of it.
    expect(by("2")).toMatchObject({
      customerOrderIndex: 3,
      customerType: "returning",
      landingPath: "/account",
      referringHost: null,
      visitSource: "direct",
      utmSource: null,
    });
    // Point of sale: no online visit, so no customer type or visit.
    expect(by("3")).toMatchObject({
      salesChannel: "Point of Sale",
      customerOrderIndex: null,
      customerType: null,
      landingPath: null,
    });
    // No app and a blank code: nulls, not empty text.
    expect(by("4")).toMatchObject({ salesChannel: null, discountCode: null, customerType: null });
  });
});

describe("attribution", () => {
  it("keeps a landing page's path, masking tokens and ids, never its query", () => {
    expect(landingPathOf("https://shop.example/collections/sale?email=a%40b.co#top")).toBe(
      "/collections/sale",
    );
    expect(landingPathOf("https://shop.example/pages/offer/a1b2c3d4e5f6a7b8c9d0")).toBe(
      "/pages/offer/:id",
    );
    expect(landingPathOf("https://shop.example/checkouts/cn/abc123/information")).toBe(
      "/checkouts",
    );
    // A market's locale before the private part doesn't let the customer's id through.
    expect(landingPathOf("https://shop.example/en-ca/account/reset/6543210987654/abc")).toBe(
      "/en-ca/account",
    );
    expect(landingPathOf("https://shop.example/12345678/orders/f00d")).toBe("/:id/orders");
    // An email address in the path, percent-encoded or not, drops the whole path.
    expect(landingPathOf("https://shop.example/pages/unsub/jane.doe%40example.com")).toBeNull();
    expect(landingPathOf("https://shop.example/")).toBe("/");
    expect(landingPathOf("/products/mug")).toBe("/products/mug");
    expect(landingPathOf(null)).toBeNull();
  });

  it("reads a very long landing page without slowing down", () => {
    // Backtracking over this took minutes: any visitor to a store can choose the address.
    const long = "!".repeat(300_000);
    expect(landingPathOf(`https://shop.example/${long}`)).toBe(`/${long}`.slice(0, 500));
    expect(landingPathOf(`https://shop.example/${long}jane@example.com`)).toBeNull();
  }, 5_000);

  it("keeps a referrer's host only, and only for web addresses", () => {
    expect(referringHostOf("https://L.Facebook.com/l.php?u=x")).toBe("l.facebook.com");
    expect(referringHostOf("android-app://com.google.android.gm")).toBeNull();
    expect(referringHostOf("not a url")).toBeNull();
  });

  it("drops a value that holds an email address, and an index below 1", () => {
    const a = attributionOf({
      discountCode: "someone@example.com",
      customerJourneySummary: {
        customerOrderIndex: 0,
        lastVisit: { utmParameters: { content: "to someone@example.com", term: " shoes " } },
      },
    });
    expect(a).toMatchObject({
      discountCode: null,
      utmContent: null,
      utmTerm: "shoes",
      customerOrderIndex: null,
      customerType: null,
    });
  });
});
