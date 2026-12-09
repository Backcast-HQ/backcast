import { describe, expect, it } from "vitest";
import {
  apiSunsetWarnings,
  connectionApiVersion,
  connectionSunsetWarning,
  defineConnector,
  describeConnectedAccount,
  discoverAccounts,
  loginIdentity,
  PermanentError,
  runSync,
  type AccountInfo,
  type ConnectorDefinition,
} from "../src/index.ts";
import {
  fakeAdsConnector,
  fakeAdsServer,
  MemoryDestination,
  testContext,
} from "../src/testing/index.ts";

const ctx = () =>
  testContext({
    config: { accountId: "1234" },
    credentials: { apiToken: "test-token-123" },
    http: fakeAdsServer().handler,
  });
const account = (over: Partial<AccountInfo> = {}): AccountInfo => ({
  id: "act_1",
  name: "Demo",
  timeZone: "America/New_York",
  currency: "USD",
  ...over,
});
const lister = (accounts: AccountInfo[]) =>
  ({ ...fakeAdsConnector, listAccounts: async () => accounts }) as ConnectorDefinition<
    { accountId: string },
    { apiToken: string }
  >;

describe("account discovery", () => {
  it("lists accounts, with nulls where a platform has no zone or currency", async () => {
    const accounts = [
      account(),
      account({ id: "sc-domain:example.test", timeZone: null, currency: null }),
    ];
    await expect(discoverAccounts(lister(accounts), ctx())).resolves.toEqual({
      accounts,
      rejected: [],
    });
    await expect(discoverAccounts(fakeAdsConnector, ctx())).resolves.toEqual({
      accounts: [],
      rejected: [],
    });
  });

  it("accepts zone names ICU resolves to old aliases", async () => {
    const zones = ["Asia/Kolkata", "Europe/Kyiv", "Etc/UTC", "America/Argentina/Buenos_Aires"];
    const accounts = zones.map((timeZone, i) => account({ id: `act_${i}`, timeZone }));
    expect((await discoverAccounts(lister(accounts), ctx())).rejected).toEqual([]);
  });

  it("leaves out bad accounts and duplicates but keeps the rest", async () => {
    const good = account({ id: "act_ok" });
    const found = await discoverAccounts(
      lister([
        account({ id: "a", timeZone: "-05:00" }),
        account({ id: "b", currency: "usd" }),
        account({ id: "c", name: "  " }),
        account({ id: "d", parentId: "" }),
        good,
        good,
      ]),
      ctx(),
    );
    expect(found.accounts).toEqual([good]);
    expect(found.rejected.map((r) => r.id)).toEqual(["a", "b", "c", "d", "act_ok"]);
  });

  it("throws when the connected account is unusable", async () => {
    const bad = {
      ...fakeAdsConnector,
      describeAccount: async () => account({ timeZone: "-05:00" }),
    } as typeof fakeAdsConnector;
    await expect(describeConnectedAccount(bad, ctx())).rejects.toBeInstanceOf(PermanentError);
  });

  it("describes the connected account", async () => {
    await expect(describeConnectedAccount(fakeAdsConnector, ctx())).resolves.toEqual({
      id: "1234",
      name: "Demo Ads",
      timeZone: "America/Chicago",
      currency: "USD",
    });
  });
});

describe("per-connection API versions", () => {
  type Config = { accountId: string; apiVersion?: string };
  const shopify = {
    ...fakeAdsConnector,
    api: {
      version: "2026-10",
      sunsetsOn: null,
      docsUrl: "https://fake-ads.test/docs/versions",
      alsoSupported: [{ version: "2026-07", sunsetsOn: "2027-07-01" }],
    },
    apiVersionOf: (config: Config) => config.apiVersion,
  } as unknown as ConnectorDefinition<Config, { apiToken: string }>;

  it("uses the config's version if supported, else the default", () => {
    expect(connectionApiVersion(shopify, { accountId: "1" }).version).toBe("2026-10");
    expect(connectionApiVersion(shopify, { accountId: "1", apiVersion: "2026-07" }).version).toBe(
      "2026-07",
    );
    expect(() => connectionApiVersion(shopify, { accountId: "1", apiVersion: "2025-01" })).toThrow(
      /no longer supports API version 2025-01; choose 2026-10/,
    );
  });

  it("fails a sync on an unsupported version before calling the platform", async () => {
    const server = fakeAdsServer();
    const result = await runSync(
      shopify,
      "ad_performance_daily",
      testContext({
        config: { accountId: "1234", apiVersion: "2025-01" },
        credentials: { apiToken: "test-token-123" },
        http: server.handler,
      }),
      new MemoryDestination(),
      { today: "2026-12-07", mode: "incremental", state: null, sleep: async () => {} },
    );
    expect(result.error).toBeInstanceOf(PermanentError);
    expect(result.state.status).toBe("failing");
    expect(server.requests).toEqual([]);
  });

  it("warns per connection and in CI for every supported version near its sunset", () => {
    const today = "2027-05-01";
    expect(
      connectionSunsetWarning(shopify, { accountId: "1", apiVersion: "2026-07" }, today),
    ).toMatchObject({
      version: "2026-07",
      daysLeft: 61,
    });
    expect(connectionSunsetWarning(shopify, { accountId: "1" }, today)).toBeNull();
    // A dropped version is a warning, not a throw, so one connection can't stop the sweep.
    expect(
      connectionSunsetWarning(shopify, { accountId: "1", apiVersion: "2025-01" }, today),
    ).toEqual({ connector: "fake-ads", version: "2025-01", dropped: true });
    expect(apiSunsetWarnings([shopify], today).map((w) => w.version)).toEqual(["2026-07"]);
  });

  it("rejects duplicate versions, and a version choice with nothing to choose", () => {
    const dup = {
      ...shopify,
      api: { ...shopify.api, alsoSupported: [{ version: "2026-10", sunsetsOn: null }] },
    };
    expect(() => defineConnector(dup)).toThrow(/listed twice/);
    const { alsoSupported: _none, ...single } = shopify.api;
    expect(() => defineConnector({ ...shopify, api: single })).toThrow(/go together/);
    expect(() =>
      defineConnector({ ...shopify, api: { ...shopify.api, alsoSupported: [] } }),
    ).toThrow(/go together/);
    const { apiVersionOf: _of, ...unchoosable } = shopify;
    expect(() => defineConnector(unchoosable)).toThrow(/go together/);
    expect(() => defineConnector(shopify)).not.toThrow();
  });
});

describe("login identity (ADR 0010)", () => {
  const withIdentity = (identityKey?: () => Promise<unknown>) =>
    ({ ...fakeAdsConnector, identityKey }) as unknown as ConnectorDefinition<
      { accountId: string },
      { apiToken: string }
    >;

  it("is null for a connector whose credentials name no person", async () => {
    expect(await loginIdentity(withIdentity(), ctx())).toBeNull();
  });

  it("returns the platform's id for the person", async () => {
    expect(
      await loginIdentity(
        withIdentity(async () => "google-user-1"),
        ctx(),
      ),
    ).toBe("google-user-1");
  });

  it("refuses an empty, overlong or non-string key", async () => {
    for (const bad of ["", "   ", " id-1", "id-1 ", "x".repeat(201), 42, undefined]) {
      await expect(
        loginIdentity(
          withIdentity(async () => bad),
          ctx(),
        ),
      ).rejects.toThrow(PermanentError);
    }
  });
});
