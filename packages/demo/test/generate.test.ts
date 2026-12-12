import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_FROM, DEMO_TO, eachDay, localDate } from "../src/calendar.ts";
import { generateDemo, type DemoDataset } from "../src/generate.ts";
import { mappings } from "@backcast/warehouse";

let data: DemoDataset;
beforeAll(() => {
  data = generateDemo();
});

const cents = (amount: string) => Math.round(Number(amount) * 100);

describe("generateDemo", () => {
  it("is identical on every run", () => {
    const again = generateDemo();
    expect(JSON.stringify(again)).toBe(JSON.stringify(data));
  });

  it("matches the pinned dataset, so a change to the generator is deliberate", () => {
    const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    expect(hash).toBe("cd41edab9b5299b6c654ef04793941cabec09ce77aa37d88baeaec6ac31b9906");
  });

  it("lands rows in exactly the shapes the warehouse mappings accept", () => {
    for (const [stream, schema] of [
      ["google-ads/campaign_performance_daily", mappings.campaignPerformanceDaily],
      ["google-ads/conversion_action_daily", mappings.conversionActionDaily],
      ["meta-ads/campaign_insights_daily", mappings.campaignInsightsDaily],
      ["meta-ads/campaign_actions_daily", mappings.campaignActionsDaily],
      ["ga4/sessions_by_channel_daily", mappings.sessionsByChannelDaily],
      ["ga4/key_events_daily", mappings.keyEventsDaily],
      ["ga4/geo_daily", mappings.geoDaily],
      ["gsc/search_by_device_daily", mappings.searchByDeviceDaily],
      ["gsc/search_by_query_daily", mappings.searchByQueryDaily],
      ["klaviyo/campaign_performance_daily", mappings.campaignSendsDaily],
      ["klaviyo/flow_performance_daily", mappings.flowSendsDaily],
      ["shopify/orders", mappings.orderRow],
      ["shopify/sales", mappings.saleLine],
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
    for (const [name, rows] of Object.entries(data.streams)) {
      // Campaigns have rows only on send days: no rows means no sends, not zero.
      if (name === "klaviyo/campaign_performance_daily") continue;
      const covered = new Set(rows.map((r) => r.date));
      expect(covered.size, name).toBe(365);
    }
    const sendDays = new Set(data.streams["klaviyo/campaign_performance_daily"].map((r) => r.date));
    expect(sendDays.size).toBeGreaterThan(100);
    expect(sendDays.size).toBeLessThan(140);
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
