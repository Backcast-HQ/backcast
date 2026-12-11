import {
  discoverAccounts,
  freshCredentials,
  loginIdentity,
  runSync,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryCredentialStore,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it, vi } from "vitest";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

const credentials = {
  clientId: "fixture-client-id.apps.example.com",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-token",
  accessToken: "fixture-access-token",
};

const context = () =>
  testContext({
    config: { propertyId: "123456789" },
    credentials,
    http: replay(recordings as Exchange[]).http,
    accountTimeZone: "America/New_York",
  });

describeConnectorContract(connector, { today: "2026-12-07", context });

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
  return { rows: dest.rows(ctx.connectionId, stream), logs: ctx.logs };
};

describe("ga4 rows", () => {
  it("lands sessions with exact amounts and the property's currency", async () => {
    const { rows } = await sync("sessions_by_channel_daily");
    expect(rows).toHaveLength(6);
    expect(rows).toContainEqual({
      date: "2026-12-02",
      channelGroup: "Organic Search",
      source: "google",
      medium: "organic",
      sessions: 389,
      engagedSessions: 270,
      screenPageViews: 976,
      keyEvents: "3",
      totalRevenue: "-35.25",
      userEngagementSeconds: 20112,
      currency: "USD",
    });
  });

  it("lands key events by event name", async () => {
    const { rows } = await sync("key_events_daily");
    expect(rows).toContainEqual({
      date: "2026-12-01",
      channelGroup: "Organic Search",
      eventName: "generate_lead",
      keyEvents: "2",
    });
  });

  it("lands sessions by country and region, and a place GA4 can't name as (not set)", async () => {
    const { rows } = await sync("geo_daily");
    expect(rows).toHaveLength(7);
    expect(rows).toContainEqual({
      date: "2026-12-01",
      countryId: "US",
      region: "California",
      channelGroup: "Paid Search",
      sessions: 80,
      engagedSessions: 52,
      screenPageViews: 170,
      keyEvents: "3",
      totalRevenue: "310.25",
      userEngagementSeconds: 3900,
      currency: "USD",
    });
    // A region with no country names nothing: it's summed into the unknown place.
    expect(rows).toContainEqual(
      expect.objectContaining({ countryId: "(not set)", region: "(not set)", sessions: 10 }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ countryId: "US", region: "(not set)", sessions: 2 }),
    );
  });

  it("produces rows the warehouse mappings accept", async () => {
    for (const row of (await sync("sessions_by_channel_daily")).rows) {
      expect(mappings.sessionsByChannelDaily.safeParse(row).success).toBe(true);
    }
    for (const row of (await sync("key_events_daily")).rows) {
      expect(mappings.keyEventsDaily.safeParse(row).success).toBe(true);
    }
    for (const row of (await sync("geo_daily")).rows) {
      expect(mappings.geoDaily.safeParse(row).success).toBe(true);
    }
  });

  it("logs what each report cost in property tokens", async () => {
    const { logs } = await sync("sessions_by_channel_daily");
    expect(logs).toContainEqual({
      message: "ga4 property tokens",
      fields: { consumed: 14, remaining: 198986 },
    });
  });
});

describe("ga4 accounts and logins", () => {
  const accountCtx = () => {
    const { credentials: c, http, log, signal, reportUsage } = context();
    return { credentials: c, http, log, signal, reportUsage };
  };

  it("describes the property with its zone and currency", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: "123456789",
      name: "Example Store - GA4",
      timeZone: "America/New_York",
      currency: "USD",
      parentId: "1000001",
    });
  });

  it("lists every property across pages of account summaries", async () => {
    const found = await discoverAccounts(connector, accountCtx());
    expect(found.rejected).toEqual([]);
    expect(found.accounts.map((a) => [a.id, a.parentId])).toEqual([
      ["123456789", "1000001"],
      ["987654321", "1000002"],
      ["987654322", "1000002"],
    ]);
  });

  it("keys the login by the Google account id", async () => {
    expect(await loginIdentity(connector, accountCtx())).toBe("109876543210987654321");
  });

  it("refreshes an expired access token and keeps the refresh token", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00.000Z") });
    const store = new MemoryCredentialStore({ credentials, expiresAt: "2026-12-07T11:00:00.000Z" });
    const { http, log, signal } = context();
    const next = await freshCredentials(
      connector,
      store,
      { loginId: "login_test", http, log, signal },
      { now: "2026-12-07T12:00:00.000Z" },
    ).finally(() => vi.useRealTimers());
    expect(next).toEqual({ ...credentials, accessToken: "fixture-new-access-token" });
    expect(store.saves).toEqual([{ credentials: next, expiresAt: "2026-12-07T12:59:59.000Z" }]);
  });
});
