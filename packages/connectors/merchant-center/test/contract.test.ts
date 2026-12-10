import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  PermanentError,
  ReauthRequiredError,
  runSync,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { connector, UnregisteredProjectError } from "../src/index.ts";
import recordings from "./fixtures/recordings.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

const credentials = {
  clientId: "fixture-client-id.apps.example.com",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-token",
  accessToken: "fixture-access-token",
};

const context = (exchanges: Exchange[] = recordings as Exchange[]) =>
  testContext({
    config: { accountId: "1234567" },
    credentials,
    http: replay(exchanges).http,
    accountTimeZone: "America/New_York",
  });

describeConnectorContract(connector, { today: "2026-12-07", context: () => context() });

const sync = async (stream: string) => {
  const dest = new MemoryDestination();
  const ctx = context();
  const result = await runSync(connector, stream, ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  expect(result.error).toBeUndefined();
  expect(result.windows.map((w) => w.window)).toEqual([{ from: "2026-10-09", to: "2026-12-07" }]);
  return dest.rows(ctx.connectionId, stream) as unknown as Record<string, unknown>[];
};

describe("merchant center rows", () => {
  it("lands every method and country, a month at a time and every page", async () => {
    const rows = await sync("performance_daily");
    expect(rows).toHaveLength(7);
    expect(rows).toContainEqual({
      date: "2026-12-01",
      marketingMethod: "ORGANIC",
      customerCountry: "US",
      clicks: 42,
      impressions: 5120,
      conversions: "1.25",
      conversionValue: "61.5",
      currency: "USD",
      currencyKey: "USD",
    });
    // From the second page, and the earlier month.
    expect(rows.map((r) => `${r.date} ${r.customerCountry}`)).toEqual(
      expect.arrayContaining(["2026-12-02 US", "2026-12-02 ZZ", "2026-11-01 US"]),
    );
  });

  it("reads a zero Google left out as 0, and Shopping conversions as not reported", async () => {
    const rows = await sync("performance_daily");
    expect(rows).toContainEqual({
      date: "2026-12-02",
      marketingMethod: "ORGANIC",
      customerCountry: "ZZ",
      clicks: 0,
      impressions: 35,
      conversions: "0",
      conversionValue: "0",
      currency: null,
      currencyKey: "",
    });
    for (const method of ["ADS", "AFFILIATE"]) {
      expect(rows.find((r) => r.marketingMethod === method)).toMatchObject({
        conversions: null,
        conversionValue: null,
        currency: null,
        currencyKey: "",
      });
    }
  });

  it("cuts by offer with each offer's catalogue attributes", async () => {
    const rows = await sync("product_daily");
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        marketingMethod: "ORGANIC",
        offerId: "sku-mug-red",
        title: "Red mug",
        categoryL2: "Kitchen",
        categoryL3: null,
        customLabel0: "summer",
        conversions: "0.25",
        conversionValue: "20",
      }),
    );
  });

  it("produces rows the warehouse mappings accept", async () => {
    for (const row of await sync("performance_daily")) {
      expect(mappings.merchantPerformanceRow.safeParse(row).success).toBe(true);
    }
    for (const row of await sync("product_daily")) {
      expect(mappings.merchantProductRow.safeParse(row).success).toBe(true);
    }
  });
  it("keys every row by strings or numbers, which the raw landing requires", async () => {
    for (const stream of connector.streams) {
      for (const row of await sync(stream.name)) {
        for (const column of stream.key) {
          const value = (row as Record<string, unknown>)[column];
          expect(["string", "number"], `${stream.name}.${column}`).toContain(typeof value);
        }
      }
    }
  });
});

describe("merchant center accounts and logins", () => {
  const accountCtx = (exchanges?: Exchange[]) => {
    const { credentials: c, http, log, signal, reportUsage } = context(exchanges);
    return { credentials: c, http, log, signal, reportUsage };
  };

  it("describes the account with its zone and no currency of its own", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: "1234567",
      name: "Example Store",
      timeZone: "America/New_York",
      currency: null,
    });
  });

  it("lists standalone accounts, and an advanced account's sub-accounts instead of it", async () => {
    const found = await discoverAccounts(connector, accountCtx());
    expect(found.accounts).toEqual([
      { id: "1234567", name: "Example Store", timeZone: "America/New_York", currency: null },
      {
        id: "3333333",
        name: "Example Outlet",
        timeZone: "Europe/London",
        currency: null,
        parentId: "7654321",
      },
      {
        id: "4444444",
        name: "Example Wholesale",
        timeZone: "Europe/London",
        currency: null,
        parentId: "7654321",
      },
      {
        id: "5555555",
        name: "Example Pop-up",
        timeZone: "Europe/Paris",
        currency: null,
        parentId: "7654321",
      },
      // Its sub-accounts can't be listed (403): it's offered as itself.
      { id: "2222222", name: "Example Test Shop", timeZone: "UTC", currency: null },
      // Google refuses the client's unregistered project here: it's still listed, so connecting
      // it says so, and the login's other accounts aren't lost.
      {
        id: "6666666",
        name: "Example Unregistered Shop",
        timeZone: "America/Chicago",
        currency: null,
      },
    ]);
  });

  it("keys the login by the Google account id", async () => {
    expect(await loginIdentity(connector, accountCtx())).toBe("109876543210987654321");
  });

  const failing = (status: number, error: Record<string, unknown>): Exchange[] => [
    {
      request: { url: "https://merchantapi.googleapis.com/accounts/v1/accounts/1234567" },
      response: { status, body: { error } },
    },
  ];

  it("says an unregistered Cloud project needs registering, not a new sign-in", async () => {
    const ctx = context(
      failing(401, {
        code: 401,
        status: "UNAUTHENTICATED",
        message:
          "GCP project with id example-project and number 123456789012 is not registered with the merchant account. Follow these steps https://developers.google.com/merchant/api/guides/quickstart#register_as_a_developer to register the GCP project with the merchant account then try calling the API again in 5 minutes.",
      }),
    );
    const checked = await connector.check(ctx);
    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.reason).toMatch(
      /isn't registered with the Merchant API.*register it once/,
    );
    await expect(connector.describeAccount?.(ctx)).rejects.toBeInstanceOf(UnregisteredProjectError);
    await expect(connector.describeAccount?.(ctx)).rejects.toBeInstanceOf(PermanentError);
  });

  it("asks to sign in again on any other 401, and reports a 403 as no access", async () => {
    await expect(
      connector.check(context(failing(401, { code: 401, status: "UNAUTHENTICATED" }))),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(
      connector.check(context(failing(403, { code: 403, status: "PERMISSION_DENIED" }))),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
