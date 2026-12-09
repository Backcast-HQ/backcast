import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  runSync,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { connector } from "../src/index.ts";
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
    // A small cap, so the fixtures exercise the (other) row.
    config: { siteUrl: "sc-domain:example.com", queryRowsPerDay: 3 },
    credentials,
    http: replay(exchanges).http,
    accountTimeZone: "America/Los_Angeles",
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
  expect(result.windows.map((w) => w.window)).toEqual([{ from: "2026-11-30", to: "2026-12-04" }]);
  return dest.rows(ctx.connectionId, stream);
};

describe("gsc rows", () => {
  it("lands every device for every day, with position as an exact decimal", async () => {
    const rows = await sync("search_by_device_daily");
    expect(rows).toHaveLength(15);
    expect(rows).toContainEqual({
      date: "2026-12-01",
      device: "MOBILE",
      clicks: 236,
      impressions: 9160,
      position: "11.09",
    });
  });

  it("keeps the top queries by clicks and by impressions and folds the rest", async () => {
    const rows = await sync("search_by_query_daily");
    const dec1 = rows.filter((r) => r.date === "2026-12-01");
    expect(dec1).toEqual([
      expect.objectContaining({ kind: "query", query: "example widgets" }),
      expect.objectContaining({ kind: "query", query: "example store" }),
      expect.objectContaining({ kind: "query", query: "buy widgets online" }),
      expect.objectContaining({ kind: "query", query: "blue widget size chart" }),
      {
        date: "2026-12-01",
        kind: "other",
        query: "(other)",
        clicks: 1,
        impressions: 318,
        // (23.2 x 75 + 18.25 x 210 + 41 x 33) / 318
        position: "21.7783018868",
      },
    ]);
    expect(rows.filter((r) => r.date === "2026-11-30")).toHaveLength(2);
  });

  it("produces rows the warehouse mappings accept", async () => {
    for (const row of await sync("search_by_device_daily")) {
      expect(mappings.searchByDeviceDaily.safeParse(row).success).toBe(true);
    }
    for (const row of await sync("search_by_query_daily")) {
      expect(mappings.searchByQueryDaily.safeParse(row).success).toBe(true);
    }
  });
});

describe("gsc accounts and logins", () => {
  const accountCtx = () => {
    const { credentials: c, http, log, signal, reportUsage } = context();
    return { credentials: c, http, log, signal, reportUsage };
  };

  it("describes the site with no zone or currency of its own", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: "sc-domain:example.com",
      name: "example.com",
      timeZone: null,
      currency: null,
    });
  });

  it("lists the sites the login is verified for", async () => {
    const found = await discoverAccounts(connector, accountCtx());
    expect(found.accounts.map((a) => a.id)).toEqual([
      "sc-domain:example.com",
      "https://shop.example.org/",
    ]);
  });

  it("refuses a site the login can see but isn't verified for", async () => {
    const ctx = context([
      {
        request: {
          url: "https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com",
        },
        response: {
          body: { siteUrl: "sc-domain:example.com", permissionLevel: "siteUnverifiedUser" },
        },
      },
    ]);
    await expect(connector.check(ctx)).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("keys the login by the Google account id", async () => {
    expect(await loginIdentity(connector, accountCtx())).toBe("109876543210987654321");
  });
});
