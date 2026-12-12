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
      newUsers: 155,
      eventCount: 2343,
      addToCarts: 38,
      checkouts: 19,
      purchases: 9,
      purchaseRevenue: "497.25",
      eventValue: "0",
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
      newUsers: 32,
      eventCount: 489,
      addToCarts: 8,
      checkouts: 4,
      purchases: 2,
      purchaseRevenue: "110.5",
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

  it("lands sessions by campaign, with its id, source, medium and channel group", async () => {
    const { rows } = await sync("campaign_daily");
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        campaignName: "spring_sale",
        campaignId: "20001",
        source: "google",
        medium: "cpc",
        channelGroup: "Paid Search",
        sessions: 120,
        purchases: 3,
        purchaseRevenue: "165.75",
      }),
    );
  });

  it("lands sessions by device and new versus returning", async () => {
    const rows = (await sync("device_daily")).rows.map((r) => mappings.deviceDaily.parse(r));
    expect(rows.map((r) => [r.deviceCategory, r.newVsReturning, r.sessions])).toEqual(
      expect.arrayContaining([
        ["mobile", "new", 250],
        ["desktop", "returning", 160],
        ["tablet", "(not set)", 8],
      ]),
    );
  });

  it("lands landing pages without query strings, folding GA4's (other) row", async () => {
    const rows = (await sync("landing_page_daily")).rows.map((r) =>
      mappings.landingPageDaily.parse(r),
    );
    const day = rows.filter((r) => r.date === "2026-12-01");
    expect(day.map((r) => [r.landingPage, r.folded, r.channelGroup, r.sessions])).toEqual(
      expect.arrayContaining([
        ["/", false, "Organic Search", 300],
        // The path with a query string is the same page: its sessions are summed in.
        ["/products/blue-mug", false, "Paid Search", 80],
        ["(not set)", false, "Direct", 4],
        ["(other)", true, "Organic Search", 12],
      ]),
    );
    expect(day).toHaveLength(4);
    expect(JSON.stringify(rows)).not.toContain("example.com");
  });

  it("lands page views by page path, without fragments", async () => {
    const { rows } = await sync("page_daily");
    expect(rows).toContainEqual({
      date: "2026-12-01",
      pagePath: "/cart",
      folded: false,
      channelGroup: "Organic Search",
      screenPageViews: 35,
      eventCount: 105,
      keyEvents: "0",
      userEngagementSeconds: 700,
    });
  });

  it("lands every event by name with its count, key events and value", async () => {
    const { rows } = await sync("events_daily");
    expect(rows).toContainEqual({
      date: "2026-12-01",
      eventName: "purchase",
      channelGroup: "Paid Search",
      eventCount: 3,
      keyEvents: "3",
      eventValue: "165.75",
      currency: "USD",
    });
    expect(rows).toContainEqual(
      expect.objectContaining({ eventName: "page_view", eventCount: 1033, keyEvents: "0" }),
    );
  });

  it("lands items by id, name, brand and category, GA4's (other) row folded", async () => {
    const { rows } = await sync("items_daily");
    expect(rows).toContainEqual({
      date: "2026-12-01",
      itemId: "SKU-MUG-BLUE",
      itemName: "Blue mug",
      itemBrand: "Fixture Goods",
      itemCategory: "Kitchen",
      folded: false,
      itemsViewed: 240,
      itemsAddedToCart: 30,
      itemsCheckedOut: 12,
      itemsPurchased: 9,
      itemRevenue: "162",
      currency: "USD",
    });
    // A blank brand is (not set); GA4's (other) row is the folded row, every key (other).
    expect(rows).toContainEqual(
      expect.objectContaining({ itemId: "SKU-TEE-1", itemBrand: "(not set)", folded: false }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        itemId: "(other)",
        itemName: "(other)",
        itemBrand: "(other)",
        itemCategory: "(other)",
        folded: true,
        itemsViewed: 15,
      }),
    );
  });

  it("lands users per day, week and month, the whole property's row apart from its groups", async () => {
    const day = (await sync("users_daily")).rows;
    expect(day).toContainEqual({
      date: "2026-12-01",
      channelGroup: "Organic Search",
      activeUsers: 300,
      totalUsers: 310,
      returningUsers: 120,
    });
    // Fewer than the groups' 390: someone came through both.
    expect(day).toContainEqual({
      date: "2026-12-01",
      channelGroup: "(all)",
      activeUsers: 370,
      totalUsers: 380,
      returningUsers: 132,
    });
    const week = (await sync("users_weekly")).rows as unknown as {
      date: string;
      channelGroup: string;
      activeUsers: number;
    }[];
    expect(week.map((r) => [r.date, r.channelGroup, r.activeUsers])).toEqual(
      expect.arrayContaining([
        ["2026-11-30", "(all)", 1800],
        ["2026-12-07", "(all)", 260],
        ["2026-11-30", "Paid Search", 400],
      ]),
    );
    const month = (await sync("users_monthly")).rows;
    expect(month).toContainEqual({
      date: "2026-12-01",
      channelGroup: "(all)",
      activeUsers: 2010,
      totalUsers: 2090,
      returningUsers: 700,
    });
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
    const recuts = {
      campaign_daily: mappings.campaignDaily,
      device_daily: mappings.deviceDaily,
      landing_page_daily: mappings.landingPageDaily,
      page_daily: mappings.pageDaily,
      events_daily: mappings.eventsDaily,
      items_daily: mappings.ga4Items.payload,
      users_daily: mappings.ga4UsersDaily.payload,
      users_weekly: mappings.ga4UsersWeekly.payload,
      users_monthly: mappings.ga4UsersMonthly.payload,
    };
    for (const [stream, schema] of Object.entries(recuts)) {
      const { rows } = await sync(stream);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(schema.safeParse(row).success).toBe(true);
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
