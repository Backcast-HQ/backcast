import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_FROM, DEMO_TO, eachDay, localDate } from "../src/calendar.ts";
import { generateDemo, type DemoDataset } from "../src/generate.ts";
import { mappings } from "@backcast/warehouse";

// Generating or walking the whole dataset takes seconds on a busy CI runner, past Vitest's 5-second
// default, so every test here gets the same room.
const GENERATE_MS = 60_000;

let data: DemoDataset;
beforeAll(() => {
  data = generateDemo();
}, GENERATE_MS);

const cents = (amount: string) => Math.round(Number(amount) * 100);

describe("generateDemo", { timeout: GENERATE_MS }, () => {
  it("is identical on every run", () => {
    const again = generateDemo();
    expect(JSON.stringify(again)).toBe(JSON.stringify(data));
  });

  it("matches the pinned dataset, so a change to the generator is deliberate", () => {
    const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    expect(hash).toBe("0059ac68375f355394432e1312c57ccc8791251ff27cdf5af8096e6d5d0af9e0");
  });

  it("lands rows in exactly the shapes the warehouse mappings accept", () => {
    for (const [stream, schema] of [
      ["google-ads/campaign_performance_daily", mappings.campaignPerformanceDaily],
      ["google-ads/conversion_action_daily", mappings.conversionActionDaily],
      ["meta-ads/campaign_insights_daily", mappings.campaignInsightsDaily],
      ["meta-ads/campaign_actions_daily", mappings.campaignActionsDaily],
      ["google-ads/ad_group_daily", mappings.adGroupDailyRow],
      ["google-ads/ad_daily", mappings.adDailyRow],
      ["google-ads/device_daily", mappings.deviceDailyRow],
      ["google-ads/keyword_daily", mappings.keywordDailyRow],
      ["google-ads/search_term_daily", mappings.searchTermDailyRow],
      ["google-ads/ad_group_action_daily", mappings.adGroupActionDailyRow],
      ["google-ads/search_share_daily", mappings.searchShareDailyRow],
      ["google-ads/reach_weekly", mappings.reachPeriodRow],
      ["google-ads/reach_monthly", mappings.reachPeriodRow],
      ["meta-ads/ad_set_insights_daily", mappings.adSetInsightsDaily],
      ["meta-ads/ad_insights_daily", mappings.adInsightsDaily],
      ["meta-ads/device_insights_daily", mappings.deviceInsightsDaily],
      ["meta-ads/ad_actions_daily", mappings.adActionsDaily],
      ["meta-ads/device_actions_daily", mappings.deviceActionsDaily],
      ["meta-ads/reach_weekly", mappings.reachPeriodRow],
      ["meta-ads/reach_monthly", mappings.reachPeriodRow],
      ["ga4/sessions_by_channel_daily", mappings.sessionsByChannelDaily],
      ["ga4/key_events_daily", mappings.keyEventsDaily],
      ["ga4/geo_daily", mappings.geoDaily],
      ["ga4/campaign_daily", mappings.campaignDaily],
      ["ga4/device_daily", mappings.deviceDaily],
      ["ga4/landing_page_daily", mappings.landingPageDaily],
      ["ga4/page_daily", mappings.pageDaily],
      ["ga4/events_daily", mappings.eventsDaily],
      ["gsc/search_by_device_daily", mappings.searchByDeviceDaily],
      ["gsc/search_by_query_daily", mappings.searchByQueryDaily],
      ["klaviyo/campaign_performance_daily", mappings.campaignSendsDaily],
      ["klaviyo/flow_performance_daily", mappings.flowSendsDaily],
      ["shopify/orders", mappings.orderRow],
      ["shopify/sales", mappings.saleLine],
      ["youtube/channel_daily", mappings.channelDaily],
      ["youtube/video_daily", mappings.videoDaily],
      ["youtube/channel_snapshot", mappings.channelSnapshot],
      ["youtube/traffic_daily", mappings.trafficDaily],
      ["semrush/domain_monthly", mappings.semrushDomainMonth],
      ["semrush/backlinks_monthly", mappings.semrushBacklinksMonth],
      ["semrush/position_tracking", mappings.semrushKeywordDay],
    ] as const) {
      for (const row of data.streams[stream])
        expect(schema.safeParse(row).success, stream).toBe(true);
    }
  });

  it("covers every day of the demo year in every daily stream", () => {
    const days = eachDay();
    expect(days).toHaveLength(365);
    expect(days[0]).toBe(DEMO_FROM);
    expect(days.at(-1)).toBe(DEMO_TO);
    for (const [name, rows] of Object.entries(data.streams) as [string, { date: string }[]][]) {
      // Campaigns have rows only on send days: no rows means no sends, not zero.
      if (name === "klaviyo/campaign_performance_daily") continue;
      const covered = new Set(rows.map((r) => r.date));
      // Users and reach by week and month are dated once per period: every ISO week and month of
      // the year.
      const periods: Record<string, number> = {
        "ga4/users_weekly": 53,
        "ga4/users_monthly": 12,
        "google-ads/reach_weekly": 53,
        "google-ads/reach_monthly": 12,
        "meta-ads/reach_weekly": 53,
        "meta-ads/reach_monthly": 12,
        // Semrush's domain figures are dated each month's 1st (ADR 0022).
        "semrush/domain_monthly": 12,
        "semrush/backlinks_monthly": 12,
      };
      const expected = periods[name] ?? 365;
      expect(covered.size, name).toBe(expected);
    }
    const sendDays = new Set(data.streams["klaviyo/campaign_performance_daily"].map((r) => r.date));
    expect(sendDays.size).toBeGreaterThan(100);
    expect(sendDays.size).toBeLessThan(140);
  });

  it("splits each ad campaign's day exactly across its ad groups, ads, devices and terms", () => {
    type Delivery = { date: string; campaignId: string; impressions: number; clicks: number };
    const totals = (rows: readonly Delivery[], keep: (r: Delivery) => boolean = () => true) => {
      const by = new Map<string, string>();
      const sums = new Map<string, [number, number]>();
      for (const r of rows.filter(keep)) {
        const key = `${r.date} ${r.campaignId}`;
        const [i, c] = sums.get(key) ?? [0, 0];
        sums.set(key, [i + r.impressions, c + r.clicks]);
      }
      for (const [k, v] of sums) by.set(k, v.join("/"));
      return by;
    };
    const google = data.streams["google-ads/campaign_performance_daily"];
    const meta = data.streams["meta-ads/campaign_insights_daily"];
    expect(totals(data.streams["google-ads/ad_group_daily"])).toEqual(totals(google));
    expect(totals(data.streams["google-ads/device_daily"])).toEqual(totals(google));
    expect(totals(data.streams["meta-ads/ad_set_insights_daily"])).toEqual(totals(meta));
    expect(totals(data.streams["meta-ads/ad_insights_daily"])).toEqual(totals(meta));
    expect(totals(data.streams["meta-ads/device_insights_daily"])).toEqual(totals(meta));
    // Ads, keywords and search terms cover the Search campaigns' ad groups whole.
    const search = (r: Delivery) => r.campaignId !== "g-103";
    expect(totals(data.streams["google-ads/ad_daily"])).toEqual(totals(google, search));
    expect(totals(data.streams["google-ads/keyword_daily"])).toEqual(totals(google, search));
    expect(totals(data.streams["google-ads/search_term_daily"])).toEqual(totals(google));
    // A group's purchase action is its own conversions, and the actions add up to the campaign's.
    const purchases = (rows: readonly { conversions: string }[]) =>
      rows.reduce((n, r) => n + Number(r.conversions), 0);
    const purchaseAction = "customers/5550001234/conversionActions/101";
    expect(
      purchases(
        data.streams["google-ads/ad_group_action_daily"].filter(
          (r) => r.conversionActionId === purchaseAction,
        ),
      ),
    ).toBe(purchases(data.streams["google-ads/ad_group_daily"]));
    expect(purchases(data.streams["meta-ads/ad_actions_daily"])).toBe(
      purchases(data.streams["meta-ads/campaign_actions_daily"]),
    );
    expect(purchases(data.streams["meta-ads/device_actions_daily"])).toBe(
      purchases(data.streams["meta-ads/campaign_actions_daily"]),
    );
  });

  it("gives reach per week and month, never above impressions, and the account under its campaigns' sum", () => {
    for (const name of [
      "google-ads/reach_weekly",
      "google-ads/reach_monthly",
      "meta-ads/reach_weekly",
      "meta-ads/reach_monthly",
    ] as const) {
      const rows = data.streams[name];
      for (const r of rows) expect(r.reach, name).toBeLessThanOrEqual(r.impressions);
      for (const date of new Set(rows.map((r) => r.date))) {
        const campaigns = rows.filter((r) => r.date === date && r.campaignId !== "");
        const account = rows.find((r) => r.date === date && r.campaignId === "");
        const sum = campaigns.reduce((n, r) => n + r.reach, 0);
        expect(account?.reach, `${name} ${date}`).toBeLessThanOrEqual(sum);
        expect(account?.reach ?? 0).toBeGreaterThanOrEqual(
          Math.max(...campaigns.map((r) => r.reach)),
        );
      }
    }
  });

  it("marks some days of thin search share with Google's bound", () => {
    const shares = data.streams["google-ads/search_share_daily"];
    expect(shares.some((r) => r.searchImpressionShare === "0.0999")).toBe(true);
    expect(shares.filter((r) => r.searchImpressionShare === "0.0999").length).toBeLessThan(
      shares.length / 4,
    );
  });

  it("keeps GA4's key events by name equal to the key event totals", () => {
    const sum = (rows: { keyEvents: string }[]) =>
      rows.reduce((n, r) => n + Number(r.keyEvents), 0);
    expect(sum(data.streams["ga4/key_events_daily"])).toBe(
      sum(data.streams["ga4/sessions_by_channel_daily"]),
    );
  });

  it("splits each day's sessions by place, adding up to the channel totals exactly", () => {
    const byDay = (
      rows: { date: string; channelGroup: string; sessions: number; totalRevenue: string }[],
    ) => {
      const out = new Map<string, [number, number]>();
      for (const r of rows) {
        const key = `${r.date}/${r.channelGroup}`;
        const [n, c] = out.get(key) ?? [0, 0];
        out.set(key, [n + r.sessions, c + cents(r.totalRevenue)]);
      }
      return out;
    };
    expect(byDay(data.streams["ga4/geo_daily"])).toEqual(
      byDay(data.streams["ga4/sessions_by_channel_daily"]),
    );
    const states = new Set(
      data.streams["ga4/geo_daily"].filter((r) => r.countryId === "US").map((r) => r.region),
    );
    expect(states.size).toBe(51);
  });

  it("splits each day's GA4 sessions by campaign, device and landing page, adding up exactly", () => {
    type Row = {
      date: string;
      channelGroup: string;
      sessions: number;
      newUsers?: number | undefined;
      purchases?: number | undefined;
      purchaseRevenue?: string | undefined;
    };
    const byDay = (rows: readonly Row[]) => {
      const out = new Map<string, string>();
      const sums = new Map<string, number[]>();
      for (const r of rows) {
        const key = `${r.date}/${r.channelGroup}`;
        const [a = 0, b = 0, c = 0, d = 0] = sums.get(key) ?? [];
        sums.set(key, [
          a + r.sessions,
          b + (r.newUsers ?? 0),
          c + (r.purchases ?? 0),
          d + cents(r.purchaseRevenue ?? "0"),
        ]);
      }
      for (const [k, v] of sums) out.set(k, v.join(","));
      return out;
    };
    const totals = byDay(data.streams["ga4/sessions_by_channel_daily"]);
    expect(byDay(data.streams["ga4/geo_daily"])).toEqual(totals);
    expect(byDay(data.streams["ga4/campaign_daily"])).toEqual(totals);
    expect(byDay(data.streams["ga4/device_daily"])).toEqual(totals);
    expect(byDay(data.streams["ga4/landing_page_daily"])).toEqual(totals);
  });

  it("keeps every GA4 row's funnel whole: no revenue without purchases, and it narrows", () => {
    for (const stream of [
      "ga4/sessions_by_channel_daily",
      "ga4/geo_daily",
      "ga4/campaign_daily",
      "ga4/device_daily",
      "ga4/landing_page_daily",
    ] as const) {
      for (const r of data.streams[stream]) {
        const purchases = r.purchases ?? 0;
        expect(purchases > 0 || cents(r.purchaseRevenue ?? "0") === 0, stream).toBe(true);
        expect(r.checkouts ?? 0, stream).toBeGreaterThanOrEqual(purchases);
        expect(r.addToCarts ?? 0, stream).toBeGreaterThanOrEqual(r.checkouts ?? 0);
        expect(r.engagedSessions, stream).toBeLessThanOrEqual(r.sessions);
      }
    }
  });

  it("keeps each GA4 item's funnel whole, and users fewer than the sum of their parts", () => {
    for (const r of data.streams["ga4/items_daily"]) {
      expect(r.itemsViewed).toBeGreaterThanOrEqual(r.itemsAddedToCart);
      expect(r.itemsAddedToCart).toBeGreaterThanOrEqual(r.itemsCheckedOut);
      expect(r.itemsCheckedOut).toBeGreaterThanOrEqual(r.itemsPurchased);
      expect(r.itemsPurchased > 0 || cents(r.itemRevenue) === 0).toBe(true);
    }
    const sum = (rows: readonly { activeUsers: number }[]) =>
      rows.reduce((n, r) => n + r.activeUsers, 0);
    const day = data.streams["ga4/users_daily"];
    for (const stream of [
      day,
      data.streams["ga4/users_weekly"],
      data.streams["ga4/users_monthly"],
    ]) {
      for (const date of new Set(stream.map((r) => r.date))) {
        const rows = stream.filter((r) => r.date === date);
        const whole = rows.filter((r) => r.channelGroup === "(all)");
        expect(whole).toHaveLength(1);
        expect(whole[0]?.activeUsers).toBeLessThanOrEqual(
          sum(rows.filter((r) => r.channelGroup !== "(all)")),
        );
      }
    }
    for (const r of [
      ...day,
      ...data.streams["ga4/users_weekly"],
      ...data.streams["ga4/users_monthly"],
    ]) {
      expect(r.returningUsers).toBeLessThanOrEqual(r.activeUsers);
      expect(r.totalUsers).toBeGreaterThanOrEqual(r.activeUsers);
    }
    for (const [grain, rows] of [
      ["week", data.streams["ga4/users_weekly"]],
      ["month", data.streams["ga4/users_monthly"]],
    ] as const) {
      for (const r of rows) {
        expect(
          grain === "month" ? r.date.endsWith("-01") : new Date(r.date).getUTCDay() === 1,
        ).toBe(true);
      }
      // A period's users are fewer than its days' sum: the same people come back.
      const all = rows.filter((r) => r.channelGroup === "(all)");
      expect(sum(all)).toBeLessThan(sum(day.filter((r) => r.channelGroup === "(all)")));
    }
  });

  it("keeps GA4's events by name equal to the event and key event totals", () => {
    const sum = (rows: readonly { eventCount: number; keyEvents: string }[]) =>
      rows.reduce<[number, number]>(
        ([e, k], r) => [e + r.eventCount, k + Number(r.keyEvents)],
        [0, 0],
      );
    const base = data.streams["ga4/sessions_by_channel_daily"].map((r) => ({
      eventCount: r.eventCount ?? 0,
      keyEvents: r.keyEvents,
    }));
    expect(sum(data.streams["ga4/events_daily"])).toEqual(sum(base));
    expect(sum(data.streams["ga4/page_daily"])).toEqual(sum(base));
    const funnel = data.streams["ga4/sessions_by_channel_daily"].reduce(
      (n, r) => n + (r.addToCarts ?? 0) - (r.checkouts ?? 0),
      0,
    );
    expect(funnel).toBeGreaterThan(0);
  });

  it("gives every order and its sales a place, the same one", () => {
    const places = new Map(
      data.streams["shopify/orders"].map((o) => [o.orderId, `${o.countryCode}/${o.region}`]),
    );
    expect(data.streams["shopify/orders"].every((o) => o.countryCode !== null)).toBe(true);
    for (const sale of data.streams["shopify/sales"]) {
      expect(`${sale.countryCode}/${sale.region}`).toBe(places.get(sale.orderId));
    }
    const states = new Set(
      data.streams["shopify/orders"].filter((o) => o.countryCode === "US").map((o) => o.regionCode),
    );
    expect(states.size).toBeGreaterThan(45);
  });

  it("keeps each day's query re-cut below the device totals", () => {
    const byDay = (rows: { date: string; impressions: number }[]) =>
      rows.reduce(
        (m, r) => m.set(r.date, (m.get(r.date) ?? 0) + r.impressions),
        new Map<string, number>(),
      );
    const totals = byDay(data.streams["gsc/search_by_device_daily"]);
    for (const [date, n] of byDay(data.streams["gsc/search_by_query_daily"])) {
      expect(n, date).toBeLessThan(totals.get(date) ?? 0);
    }
  });

  it("keeps counts consistent", () => {
    for (const r of data.streams["google-ads/campaign_performance_daily"]) {
      expect(r.clicks).toBeLessThanOrEqual(r.impressions);
      expect(Number(r.conversions)).toBeGreaterThanOrEqual(0);
    }
    for (const r of data.streams["meta-ads/campaign_insights_daily"]) {
      expect(r.clicks).toBeLessThanOrEqual(r.impressions);
    }
    for (const r of data.streams["ga4/sessions_by_channel_daily"]) {
      expect(r.engagedSessions).toBeLessThanOrEqual(r.sessions);
    }
    for (const r of data.streams["gsc/search_by_device_daily"]) {
      expect(r.clicks).toBeLessThanOrEqual(r.impressions);
    }
    for (const stream of [
      "klaviyo/campaign_performance_daily",
      "klaviyo/flow_performance_daily",
    ] as const) {
      for (const r of data.streams[stream]) {
        expect(r.delivered + r.bounced).toBe(r.recipients);
        expect(r.opens).toBeLessThanOrEqual(r.delivered);
        expect(r.clicks).toBeLessThanOrEqual(r.delivered);
        if (r.sendChannel === "email") expect(r.clicks).toBeLessThanOrEqual(r.opens);
        else expect(r.opens).toBe(0);
      }
    }
  });

  it("writes every amount as an exact two-place decimal", () => {
    const amounts = [
      ...data.streams["meta-ads/campaign_insights_daily"].map((r) => r.spend),
      ...data.streams["shopify/sales"].flatMap((r) => [
        r.totalAmount,
        r.totalDiscountBeforeTaxes,
        r.totalTax,
      ]),
    ];
    for (const a of amounts) expect(a).toMatch(/^-?\d+\.\d{2}$/);
  });

  it("gives every order product lines and a shipping line, and returns less than it sold", () => {
    const byOrder = new Map<string, { products: number; shipping: number; net: number }>();
    for (const r of data.streams["shopify/sales"]) {
      const o = byOrder.get(r.orderId) ?? { products: 0, shipping: 0, net: 0 };
      if (r.actionType === "ORDER" && r.lineType === "PRODUCT") o.products++;
      if (r.lineType === "SHIPPING") o.shipping++;
      o.net += cents(r.totalAmount);
      byOrder.set(r.orderId, o);
    }
    expect(byOrder.size).toBe(data.streams["shopify/orders"].length);
    for (const [id, o] of byOrder) {
      expect(o.products, id).toBeGreaterThanOrEqual(1);
      expect(o.shipping, id).toBe(1);
      expect(o.net, id).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns some orders weeks later, inside the demo year", () => {
    const placed = new Map(data.streams["shopify/orders"].map((o) => [o.orderId, o.processedAt]));
    const returns = data.streams["shopify/sales"].filter((r) => r.actionType === "RETURN");
    expect(returns.length).toBeGreaterThan(500);
    for (const r of returns) {
      const days =
        (Date.parse(r.happenedAt) - Date.parse(placed.get(r.orderId) ?? "")) / 86_400_000;
      expect(days).toBeGreaterThanOrEqual(7);
      expect(r.date <= DEMO_TO).toBe(true);
      expect(Number(r.totalAmount)).toBeLessThan(0);
    }
  });

  it("buckets each order and sale into its day in the brand's time zone", () => {
    const tz = data.brand.reportingTimeZone;
    for (const o of data.streams["shopify/orders"]) {
      expect(localDate(new Date(o.processedAt), tz)).toBe(o.date);
    }
    for (const r of data.streams["shopify/sales"]) {
      expect(localDate(new Date(r.happenedAt), tz)).toBe(r.date);
    }
    // Evening orders in New York land on the next UTC day, so the two calendars really differ.
    const crossing = data.streams["shopify/orders"].filter(
      (o) => o.processedAt.slice(0, 10) !== o.date,
    );
    expect(crossing.length).toBeGreaterThan(1000);
  });

  it("gives each order a unique id and mixes new and returning customers by hashed key", () => {
    const orders = data.streams["shopify/orders"];
    expect(new Set(orders.map((o) => o.orderId)).size).toBe(orders.length);
    const seen = new Set<string>();
    let returning = 0;
    for (const o of orders) {
      // Guest checkouts (no key) are never returning customers.
      if (o.customerKey !== null) {
        if (seen.has(o.customerKey)) returning++;
        seen.add(o.customerKey);
      }
      expect(o.customerKey).toMatch(/^[0-9a-f]{64}$/);
      expect(o.test).toBe(false);
    }
    expect(returning / orders.length).toBeGreaterThan(0.3);
    expect(returning / orders.length).toBeLessThan(0.42);
  });

  it("gives orders a customer type from each customer's order count, a channel and a last visit", () => {
    const orders = data.streams["shopify/orders"];
    const typed = orders.filter((o) => o.customerType !== null);
    const returning = typed.filter((o) => o.customerType === "returning").length / typed.length;
    expect(returning).toBeGreaterThan(0.25);
    expect(returning).toBeLessThan(0.45);
    for (const o of typed) {
      expect(o.customerType === "new").toBe(o.customerOrderIndex === 1);
    }
    // Point of sale has no online visit, so no type; most orders are online.
    const pos = orders.filter((o) => o.salesChannel === "Point of Sale");
    expect(pos.length / orders.length).toBeGreaterThan(0.04);
    expect(pos.every((o) => o.customerType === null && o.landingPath === null)).toBe(true);
    // UTM campaigns name the demo's own ad campaigns, so orders line up with them.
    expect(new Set(orders.map((o) => o.utmCampaign))).toContain("Search | Brand");
    // A sale carries its order's attribution.
    const byOrder = new Map(orders.map((o) => [o.orderId, o]));
    for (const s of data.streams["shopify/sales"].slice(0, 500)) {
      expect(s.customerType).toBe(byOrder.get(s.orderId)?.customerType);
    }
  });

  it("sells products from a small catalog, returns the product sold, and ships none", () => {
    const sales = data.streams["shopify/sales"];
    const products = sales.filter((s) => s.lineType === "PRODUCT");
    expect(products.every((s) => s.productTitle && s.vendor && s.sku && s.productType)).toBe(true);
    expect(new Set(products.map((s) => s.productTitle)).size).toBe(6);
    expect(new Set(products.map((s) => s.vendor))).toEqual(new Set(["Demo Roasters", "Brewline"]));
    expect(sales.filter((s) => s.lineType === "SHIPPING").every((s) => s.productId === null)).toBe(
      true,
    );
    const firstLine = new Map<string, string | null>();
    for (const s of products) {
      if (s.actionType === "ORDER" && !firstLine.has(s.orderId)) {
        firstLine.set(s.orderId, s.sku);
      }
    }
    const returns = products.filter((s) => s.actionType === "RETURN");
    expect(returns.length).toBeGreaterThan(0);
    for (const r of returns) expect(r.sku).toBe(firstLine.get(r.orderId));
  });

  it("adds each YouTube day's videos and (other) up to the channel's day exactly", () => {
    const videos = data.streams["youtube/video_daily"];
    const measures = [
      "views",
      "likes",
      "comments",
      "shares",
      "subscribersGained",
      "subscribersLost",
    ] as const;
    for (const day of data.streams["youtube/channel_daily"]) {
      const rows = videos.filter((v) => v.date === day.date);
      // Top videos by views first, then the one (other) row.
      expect(rows.at(-1)?.folded, day.date).toBe(true);
      expect(
        rows.filter((v) => v.folded),
        day.date,
      ).toHaveLength(1);
      const views = rows.slice(0, -1).map((v) => v.views);
      expect(views, day.date).toEqual([...views].sort((a, b) => b - a));
      for (const m of measures) {
        expect(
          rows.reduce((n, v) => n + v[m], 0),
          `${day.date} ${m}`,
        ).toBe(day[m]);
      }
      const minutes = rows.reduce((n, v) => n + Number(v.watchMinutes), 0);
      expect(minutes, day.date).toBe(Number(day.watchMinutes));
    }
    // Every format shows up, and listed videos are named.
    const listed = videos.filter((v) => !v.folded);
    expect(new Set(listed.map((v) => v.format))).toEqual(new Set(["video", "short", "live"]));
    expect(listed.every((v) => v.title !== null && v.durationSeconds !== null)).toBe(true);
  });

  it("splits each YouTube day by traffic source and content type, adding up exactly", () => {
    const traffic = data.streams["youtube/traffic_daily"];
    const byDay = new Map<string, { views: number; minutes: number; keys: Set<string> }>();
    for (const t of traffic) {
      const d = byDay.get(t.date) ?? { views: 0, minutes: 0, keys: new Set<string>() };
      d.views += t.views;
      d.minutes += Number(t.watchMinutes);
      const key = `${t.trafficSource}|${t.contentType}`;
      expect(d.keys.has(key), `${t.date} ${key}`).toBe(false);
      d.keys.add(key);
      byDay.set(t.date, d);
    }
    for (const day of data.streams["youtube/channel_daily"]) {
      expect(byDay.get(day.date)?.views, day.date).toBe(day.views);
      expect(byDay.get(day.date)?.minutes, day.date).toBe(Number(day.watchMinutes));
    }
    expect(new Set(traffic.map((t) => t.contentType))).toEqual(new Set(["video", "short", "live"]));
  });

  it("rounds YouTube's subscriber count down to three significant figures, and grows it", () => {
    const snaps = data.streams["youtube/channel_snapshot"];
    for (const s of snaps) {
      const n = s.subscribers ?? 0;
      const step = 10 ** (Math.floor(Math.log10(n)) - 2);
      expect(n % step, s.date).toBe(0);
    }
    expect(snaps.at(-1)?.subscribers ?? 0).toBeGreaterThan(snaps[0]?.subscribers ?? 0);
  });

  it("peaks on Black Friday and Cyber Monday", () => {
    const byDay = new Map<string, number>();
    for (const r of data.streams["shopify/sales"]) {
      if (r.actionType !== "ORDER") continue;
      byDay.set(r.date, (byDay.get(r.date) ?? 0) + cents(r.totalAmount));
    }
    const average = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size;
    expect(byDay.get("2026-11-27")).toBeGreaterThan(2 * average);
    expect(byDay.get("2026-11-30")).toBeGreaterThan(2 * average);
  });
});
