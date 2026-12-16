// The browser checks' stand-in for Google answers only when asked for, and never in production;
// everything else goes out through the guarded network, never the global fetch (ADR 0040).
import { PermanentError } from "@backcast/connectors-sdk";
import { privateAddressIn } from "@backcast/connectors-sdk/egress";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { withConnection, type ConnectDeps, type ProviderSetup } from "../lib/connect.ts";
import { providerSetup } from "../lib/connectors.ts";
import {
  connectHttp,
  E2E_DEMO_GOOGLE_TOKEN,
  e2eDemoLogin,
  e2eGrantCode,
} from "../lib/e2e-google.ts";

const metadata = new Request(
  "https://sheets.googleapis.com/v4/spreadsheets/1E2eSheetPhone0000000000000",
);

describe("connectHttp", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the network unless the fake is on, and always in production", async () => {
    const network = vi.fn(async () => new Response("network"));
    for (const env of [
      {},
      { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "production" },
      { BACKCAST_E2E_FAKE_GOOGLE: "yes" },
    ]) {
      expect(await (await connectHttp(env, network)(metadata)).text()).toBe("network");
    }
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("answers Google's endpoints as a login per refresh token, and a fixture sheet", async () => {
    const guarded = vi.fn(async () => new Response("guarded"));
    const network = vi.fn(async () => new Response("network"));
    const http = connectHttp(
      { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" },
      guarded,
      network,
    );
    const token = (await (
      await http(
        new Request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({ refresh_token: "phone" }),
        }),
      )
    ).json()) as { access_token: string };
    const me = await http(
      new Request("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${token.access_token}` },
      }),
    );
    expect(await me.json()).toEqual({ sub: "e2e-phone" });
    expect(await (await http(metadata)).json()).toMatchObject({
      properties: { title: "E2E media plan" },
    });
    const other = await http(new Request("https://sheets.googleapis.com/v4/spreadsheets/1Other"));
    expect(other.status).toBe(404);
    // Anything else goes to the other platforms' stand-ins, which patch the global fetch.
    await http(new Request("https://example.com/"));
    expect(network).toHaveBeenCalledTimes(1);
    expect(guarded).not.toHaveBeenCalled();
  });

  it("by default refuses private addresses, and never sends through the global fetch", async () => {
    const global = vi.fn(async () => new Response("wrapped"));
    vi.stubGlobal("fetch", global);
    for (const env of [{}, { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "production" }]) {
      for (const url of [
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1:5432/",
        "http://localhost:5432/",
      ]) {
        const failed = await connectHttp(env)(new Request(url)).catch((e: unknown) => e);
        expect(failed).toBeInstanceOf(PermanentError);
        expect(privateAddressIn(failed)).not.toBeNull();
      }
    }
    expect(global).not.toHaveBeenCalled();
  });

  it("trades a spec's sign-in code for its refresh token and scopes, and refuses any other", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("network")),
    );
    const http = connectHttp({ BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" });
    const trade = (code: string) =>
      http(
        new Request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({ grant_type: "authorization_code", code }),
        }),
      );
    const ok = await trade(e2eGrantCode("rt-phone", "openid scope-a"));
    expect(await ok.json()).toMatchObject({ refresh_token: "rt-phone", scope: "openid scope-a" });
    expect((await trade("not-ours")).status).toBe(400);
    expect((await trade("e2e-grant.bad")).status).toBe(400);
  });
});

describe("the demo's GA4 and Google Ads catalogs", () => {
  const env = { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" };
  const network = vi.fn(async () => new Response("network"));
  const http = connectHttp(env, network, network);
  const bearer = { Authorization: `Bearer e2e-${E2E_DEMO_GOOGLE_TOKEN}` };
  const context = (config: Record<string, string>) =>
    ({
      credentials: {
        clientId: "e2e-client",
        clientSecret: "e2e-secret",
        refreshToken: E2E_DEMO_GOOGLE_TOKEN,
        accessToken: `e2e-${E2E_DEMO_GOOGLE_TOKEN}`,
      },
      http,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      signal: AbortSignal.timeout(5000),
      reportUsage: () => {},
      connectionId: "e2e",
      loginId: "e2e",
      config,
      accountTimeZone: "America/New_York",
      pseudonymize: (value: string) => value,
    }) as never;
  const ga4Fields = ga4.fields as NonNullable<typeof ga4.fields>;
  const adsFields = googleAds.fields as NonNullable<typeof googleAds.fields>;

  it("reads through the GA4 connector: picks offered, a person's field and a rate not", async () => {
    const ctx = context({ propertyId: "555000123" });
    const by = new Map((await ga4Fields.catalog(ctx)).map((e) => [e.id, e]));
    expect(by.get("customEvent:e2e_sf_narrow")).toMatchObject({
      kind: "dimension",
      family: "event",
    });
    expect(by.get("customEvent:quote_value")).toMatchObject({ kind: "metric", aggregation: "sum" });
    expect(by.get("pagePath")?.standard).toBeTruthy();
    expect(by.get("customUser:customer_email")?.personal).toBe(true);
    expect(by.get("bounceRate")?.aggregation).toBe("ratio");
    const form = by.get("customEvent:form_id");
    expect((await ga4Fields.check(ctx, { fields: [form as never] })).ok).toBe(true);
  });

  it("reads through the Google Ads connector, and the demo account's stream answers", async () => {
    const ctx = context({ customerId: "5550001234" });
    const entries = await adsFields.catalog(ctx);
    const adNetwork = entries.find((e) => e.id === "segments.ad_network_type");
    expect(adNetwork).toMatchObject({ kind: "dimension", family: "campaign" });
    expect(entries.find((e) => e.id === "metrics.all_conversions_value")).toMatchObject({
      kind: "metric",
      aggregation: "sum",
    });
    expect((await adsFields.check(ctx, { fields: [adNetwork as never] })).ok).toBe(true);
    const stream = await http(
      new Request(
        "https://googleads.googleapis.com/v26/customers/5550001234/googleAds:searchStream",
        {
          method: "POST",
          headers: bearer,
          body: JSON.stringify({ query: "SELECT customer.currency_code FROM customer" }),
        },
      ),
    );
    expect(await stream.json()).toEqual([
      { results: [], fieldMask: "customer.currencyCode", requestId: "e2e-request" },
    ]);
  });

  it("answers only the demo's login, property and account, and never in production", async () => {
    network.mockClear();
    const other = { Authorization: "Bearer e2e-someone-else" };
    const ads = "https://googleads.googleapis.com/v26";
    const metadata = (id: string, headers: Record<string, string>) =>
      new Request(`https://analyticsdata.googleapis.com/v1beta/properties/${id}/metadata`, {
        headers,
      });
    const post = (url: string, headers: Record<string, string>) =>
      new Request(url, { method: "POST", headers, body: "{}" });
    for (const request of [
      metadata("555000123", other),
      metadata("123456789", bearer),
      post(`${ads}/googleAdsFields:search`, other),
      post(`${ads}/customers/1234567890/googleAds:searchStream`, bearer),
    ]) {
      expect(await (await http(request)).text()).toBe("network");
    }
    expect(network).toHaveBeenCalledTimes(4);
    const live = connectHttp({ ...env, NODE_ENV: "production" }, network);
    expect(await (await live(metadata("555000123", bearer))).text()).toBe("network");
  });

  it("gives the demo's property and account a stand-in login in e2e runs only", () => {
    expect(e2eDemoLogin("ga4", "properties/555000123", env)?.config).toEqual({
      propertyId: "555000123",
    });
    expect(e2eDemoLogin("google-ads", "555-000-1234", env)?.config).toEqual({
      customerId: "5550001234",
    });
    expect(e2eDemoLogin("ga4", "properties/123456789", env)).toBeNull();
    expect(e2eDemoLogin("meta-ads", "act_5550001234", env)).toBeNull();
    expect(e2eDemoLogin("ga4", "properties/555000123", {})).toBeNull();
    expect(
      e2eDemoLogin("ga4", "properties/555000123", { ...env, NODE_ENV: "production" }),
    ).toBeNull();
  });

  it("reaches a connection with no login through the stand-in, and refuses without one", async () => {
    const setup = providerSetup("ga4") as ProviderSetup;
    const deps = (standIn: boolean): ConnectDeps => ({
      db: {} as never,
      vault: { pseudonymizer: async () => (value: string) => value } as never,
      workspaceId: "e2e",
      write: async (fn) => fn({} as never),
      http,
      log: () => {},
      now: () => new Date(),
      ...(standIn ? { standInLogin: (p, a) => e2eDemoLogin(p, a, env) } : {}),
    });
    const demo = {
      id: "e2e",
      config: {},
      accountTimeZone: null,
      loginIds: [],
      externalAccountId: "properties/555000123",
    };
    // The stale access token is traded at the fake token endpoint first, as a stored login's is.
    const token = await withConnection(deps(true), setup, demo, async (ctx) => {
      expect(ctx.config).toEqual({ propertyId: "555000123" });
      return (ctx.credentials as { accessToken: string }).accessToken;
    });
    expect(token).toBe(`e2e-${E2E_DEMO_GOOGLE_TOKEN}`);
    await expect(withConnection(deps(false), setup, demo, async () => "read")).rejects.toThrow(
      "No working Google Analytics 4 login reaches this account",
    );
  });
});
