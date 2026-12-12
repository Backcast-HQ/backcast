// GA4's wider data (ADR 0033): the funnel on the base report, null where raw predates it, and the
// campaign, device, landing page, page and event re-cuts, loaded.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webItemDaily,
  webSessionsDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/New_York" };

const measures = (sessions: number) => ({
  sessions,
  engagedSessions: sessions - 1,
  screenPageViews: sessions * 2,
  keyEvents: "1",
  totalRevenue: "10.5",
  userEngagementSeconds: sessions * 30,
  newUsers: 2,
  eventCount: sessions * 5,
  addToCarts: 3,
  checkouts: 2,
  purchases: 1,
  purchaseRevenue: "49.99",
  currency: "USD",
});

describe("GA4 mappings", () => {
  it("maps a base row from before the funnel with null funnel columns, never 0", () => {
    const { newUsers: _n, eventCount: _e, addToCarts: _a, checkouts: _c, ...older } = measures(5);
    const { purchases: _p, purchaseRevenue: _r, ...oldest } = older;
    const [row] = mappings.ga4Sessions.map(
      mappings.sessionsByChannelDaily.parse({
        date: "2026-03-01",
        channelGroup: "Direct",
        source: "(direct)",
        medium: "(none)",
        ...oldest,
      }),
      ctx,
    );
    expect(row).toMatchObject({
      sessions: 5,
      newUsers: null,
      eventCount: null,
      addToCarts: null,
      checkouts: null,
      purchases: null,
      purchaseRevenue: null,
      eventValue: null,
    });
  });

  it("refuses a path with a query string, and (other) on any row but the folded one", () => {
    const page = {
      date: "2026-03-01",
      folded: false,
      channelGroup: "Direct",
      screenPageViews: 1,
      eventCount: 1,
      keyEvents: "0",
      userEngagementSeconds: 1,
    };
    expect(mappings.pageDaily.safeParse({ ...page, pagePath: "/a?email=x" }).success).toBe(false);
    expect(mappings.pageDaily.safeParse({ ...page, pagePath: "/a" }).success).toBe(true);
    expect(
      mappings.ga4Pages.payload.safeParse({ ...page, pagePath: "/a", folded: true }).success,
    ).toBe(false);
    expect(
      mappings.ga4Pages.payload.safeParse({ ...page, pagePath: "(other)", folded: false }).success,
    ).toBe(false);
  });
});

describe("GA4 item and users mappings", () => {
  const item = {
    date: "2026-03-01",
    itemId: "SKU-1",
    itemName: "Blue mug",
    itemBrand: "Fixture Goods",
    itemCategory: "Kitchen",
    folded: false,
    itemsViewed: 10,
    itemsAddedToCart: 2,
    itemsCheckedOut: 1,
    itemsPurchased: 1,
    itemRevenue: "18.00",
    currency: "USD",
  };

  it("keeps (other) for the folded item alone", () => {
    expect(mappings.ga4Items.payload.safeParse(item).success).toBe(true);
    expect(mappings.ga4Items.payload.safeParse({ ...item, folded: true }).success).toBe(false);
    expect(
      mappings.ga4Items.payload.safeParse({ ...item, itemId: "(other)", folded: false }).success,
    ).toBe(false);
  });

  it("maps the whole property's users to a null channel group, and refuses more returning than users", () => {
    const users = {
      date: "2026-03-02",
      channelGroup: "(all)",
      activeUsers: 10,
      totalUsers: 11,
      returningUsers: 4,
    };
    const [row] = mappings.ga4UsersWeekly.map(mappings.ga4UsersWeekly.payload.parse(users), ctx);
    expect(row).toMatchObject({ date: "2026-03-02", channelGroup: null, activeUsers: 10 });
    const [grouped] = mappings.ga4UsersDaily.map(
      mappings.ga4UsersDaily.payload.parse({ ...users, channelGroup: "Direct" }),
      ctx,
    );
    expect(grouped?.channelGroup).toBe("Direct");
    expect(
      mappings.ga4UsersMonthly.payload.safeParse({ ...users, returningUsers: 11 }).success,
    ).toBe(false);
  });
});

describe.runIf(adminUrl)("GA4 mappings, loaded", () => {
  const ws = randomUUID();
  const ga4 = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const landAndLoad = async (stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(ga4, stream, window, rows as never);
    const load = mappings.windowLoaderFor("ga4", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: ga4,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/New_York",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ga4_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: ga4,
        brandId: brand,
        provider: "ga4",
        externalAccountId: "alpha-ga4",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the base report's funnel and event value", async () => {
    const rows = [
      {
        date: "2026-03-01",
        channelGroup: "Paid Search",
        source: "google",
        medium: "cpc",
        ...measures(40),
        eventValue: "12.5",
      },
    ];
    expect(
      await landAndLoad("sessions_by_channel_daily", ["channelGroup", "source", "medium"], rows),
    ).toBe(1);
    const [row] = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(webSessionsDaily));
    expect(row).toMatchObject({
      newUsers: 2,
      eventCount: 200,
      addToCarts: 3,
      checkouts: 2,
      purchases: 1,
      purchaseRevenue: "49.990000",
      eventValue: "12.500000",
    });
  });

  it("loads sessions by campaign, and by device and new versus returning", async () => {
    const campaign = {
      date: "2026-03-01",
      campaignName: "spring_sale",
      campaignId: "20001",
      source: "google",
      medium: "cpc",
      channelGroup: "Paid Search",
      ...measures(40),
    };
    expect(
      await landAndLoad(
        "campaign_daily",
        ["campaignName", "campaignId", "source", "medium", "channelGroup"],
        [campaign, { ...campaign, campaignName: "(not set)", campaignId: "(not set)" }],
      ),
    ).toBe(2);
    const device = (deviceCategory: string, newVsReturning: string, sessions: number) => ({
      date: "2026-03-02",
      deviceCategory,
      newVsReturning,
      channelGroup: "Direct",
      ...measures(sessions),
    });
    expect(
      await landAndLoad(
        "device_daily",
        ["deviceCategory", "newVsReturning", "channelGroup"],
        [device("mobile", "new", 30), device("desktop", "returning", 20)],
      ),
    ).toBe(2);
    const stored = await c.tenant.withWorkspace(ws, async (tx) => ({
      campaigns: await tx
        .select({ name: webCampaignDaily.campaignName, purchases: webCampaignDaily.purchases })
        .from(webCampaignDaily)
        .orderBy(asc(webCampaignDaily.campaignName)),
      devices: await tx
        .select({ device: webDeviceDaily.deviceCategory, sessions: webDeviceDaily.sessions })
        .from(webDeviceDaily)
        .orderBy(asc(webDeviceDaily.sessions)),
    }));
    expect(stored).toEqual({
      campaigns: [
        { name: "(not set)", purchases: 1 },
        { name: "spring_sale", purchases: 1 },
      ],
      devices: [
        { device: "desktop", sessions: 20 },
        { device: "mobile", sessions: 30 },
      ],
    });
  });

  it("loads landing pages and pages, with the folded tail", async () => {
    const landing = (landingPage: string, folded: boolean, sessions: number) => ({
      date: "2026-03-01",
      landingPage,
      folded,
      channelGroup: "Organic Search",
      ...measures(sessions),
    });
    expect(
      await landAndLoad(
        "landing_page_daily",
        ["landingPage", "channelGroup"],
        [landing("/", false, 50), landing("(other)", true, 9)],
      ),
    ).toBe(2);
    const page = (pagePath: string, folded: boolean, views: number) => ({
      date: "2026-03-01",
      pagePath,
      folded,
      channelGroup: "Organic Search",
      screenPageViews: views,
      eventCount: views * 3,
      keyEvents: "0.5",
      userEngagementSeconds: views * 10,
    });
    expect(
      await landAndLoad(
        "page_daily",
        ["pagePath", "channelGroup"],
        [page("/", false, 80), page("(other)", true, 7)],
      ),
    ).toBe(2);
    const stored = await c.tenant.withWorkspace(ws, async (tx) => ({
      landing: await tx
        .select({ page: webLandingPageDaily.landingPage, folded: webLandingPageDaily.folded })
        .from(webLandingPageDaily)
        .orderBy(asc(webLandingPageDaily.sessions)),
      pages: await tx
        .select({ path: webPageDaily.pagePath, views: webPageDaily.screenPageViews })
        .from(webPageDaily)
        .orderBy(asc(webPageDaily.screenPageViews)),
    }));
    expect(stored).toEqual({
      landing: [
        { page: "(other)", folded: true },
        { page: "/", folded: false },
      ],
      pages: [
        { path: "(other)", views: 7 },
        { path: "/", views: 80 },
      ],
    });
  });

  it("loads every event by name, with its value", async () => {
    const event = (eventName: string, eventCount: number, keyEvents: string, value: string) => ({
      date: "2026-03-01",
      eventName,
      channelGroup: "Paid Search",
      eventCount,
      keyEvents,
      eventValue: value,
      currency: "USD",
    });
    expect(
      await landAndLoad(
        "events_daily",
        ["eventName", "channelGroup"],
        [event("page_view", 900, "0", "0"), event("purchase", 3, "3", "165.75")],
      ),
    ).toBe(2);
    const stored = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          name: webEventDaily.eventName,
          count: webEventDaily.eventCount,
          value: webEventDaily.eventValue,
        })
        .from(webEventDaily)
        .orderBy(asc(webEventDaily.eventName)),
    );
    expect(stored).toEqual([
      { name: "page_view", count: 900, value: "0.000000" },
      { name: "purchase", count: 3, value: "165.750000" },
    ]);
  });

  it("loads items, and users by day, week and month with the whole property's row apart", async () => {
    expect(
      await landAndLoad(
        "items_daily",
        ["itemId", "itemName", "itemBrand", "itemCategory"],
        [
          {
            date: "2026-03-01",
            itemId: "SKU-1",
            itemName: "Blue mug",
            itemBrand: "Fixture Goods",
            itemCategory: "Kitchen",
            folded: false,
            itemsViewed: 10,
            itemsAddedToCart: 2,
            itemsCheckedOut: 1,
            itemsPurchased: 1,
            itemRevenue: "18.00",
            currency: "USD",
          },
        ],
      ),
    ).toBe(1);
    const users = (date: string, channelGroup: string, activeUsers: number) => ({
      date,
      channelGroup,
      activeUsers,
      totalUsers: activeUsers,
      returningUsers: 0,
    });
    for (const [stream, date] of [
      ["users_daily", "2026-03-01"],
      ["users_weekly", "2026-03-02"],
      ["users_monthly", "2026-03-01"],
    ] as const) {
      expect(
        await landAndLoad(
          stream,
          ["channelGroup"],
          [users(date, "Direct", 30), users(date, "Email", 20), users(date, "(all)", 45)],
        ),
        stream,
      ).toBe(3);
    }
    const stored = await c.tenant.withWorkspace(ws, async (tx) => ({
      items: await tx.select({ revenue: webItemDaily.itemRevenue }).from(webItemDaily),
      day: await tx
        .select({ group: webUsersDaily.channelGroup, users: webUsersDaily.activeUsers })
        .from(webUsersDaily)
        .orderBy(asc(webUsersDaily.channelGroup)),
      week: await tx.select({ date: webUsersWeekly.date }).from(webUsersWeekly),
      month: await tx.select({ date: webUsersMonthly.date }).from(webUsersMonthly),
    }));
    expect(stored.items).toEqual([{ revenue: "18.000000" }]);
    expect(stored.day).toEqual([
      { group: "Direct", users: 30 },
      { group: "Email", users: 20 },
      { group: null, users: 45 },
    ]);
    expect(stored.week.map((r) => r.date)).toEqual(["2026-03-02", "2026-03-02", "2026-03-02"]);
    expect(stored.month).toHaveLength(3);
  });
});
