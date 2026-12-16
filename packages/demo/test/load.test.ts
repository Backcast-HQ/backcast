// The demo loader: the generator's rows land in raw and load into wh through the real mappings,
// with sums matching the generator to the cent, and a reload changing nothing.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  connect,
  effortLinks,
  efforts,
  engagements,
  emailFlowDaily,
  listBlends,
  listCustomMetrics,
  listLookupEntries,
  listLookups,
  rawRecords,
  searchDeviceDaily,
  shopifyOrders,
  shopifySales,
  syncState,
  updateLookup,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { runQuery } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_FROM } from "../src/calendar.ts";
import {
  createDemoCustomMetrics,
  createDemoLookup,
  DEMO_WORKSPACE,
  demoLoaded,
  generateDemo,
  loadDemo,
} from "../src/index.ts";

const DEMO_BRAND_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
const FROM = "2026-01-01";
const TO = "2026-02-28";
const cents = (amount: string) => Math.round(Number(amount) * 100);

describe.runIf(adminUrl)("loadDemo", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  let loaded = 0;
  const data = generateDemo();
  const inRange = (date: string) => date >= FROM && date <= TO;
  // Orders placed in range, and earlier orders with a return in range.
  const orderIds = new Set([
    ...data.streams["shopify/orders"].filter((o) => inRange(o.date)).map((o) => o.orderId),
    ...data.streams["shopify/sales"].filter((r) => inRange(r.date)).map((r) => r.orderId),
  ]);

  const totals = () =>
    c.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
      const [row] = await tx
        .select({
          orders: sql<number>`(select count(*)::int from ${shopifyOrders})`,
          sales: sql<string>`(select coalesce(sum(total_amount), 0) from ${shopifySales})`,
          spend: sql<string>`(select coalesce(sum(spend), 0) from ${adCampaignDaily})`,
          flowOrders: sql<number>`(select coalesce(sum(conversions), 0)::int from ${emailFlowDaily})`,
          raw: sql<number>`(select count(*)::int from ${rawRecords})`,
        })
        .from(workspaces);
      return row;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_demo_load");
    c = connect(db.appUrl, { max: 4 });
    loaded = await loadDemo(c, { from: FROM, to: TO });
  }, 300_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the YouTube channel in Pacific days with no currency, its videos and traffic adding up to it", async () => {
    const rows = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.execute<{
        zones: string[];
        currency: string | null;
        days: number;
        off: number;
        trafficOff: number;
      }>(sql`
        select
          (select array_agg(distinct source_tz) from wh.social_account_daily) as zones,
          (select account_currency from connections where provider = 'youtube') as currency,
          (select count(*)::int from wh.social_account_daily) as days,
          (select count(*)::int from wh.social_account_daily a
            cross join lateral (
              select sum(p.video_views) as v, sum(p.watch_minutes) as m,
                sum(p.followers_gained) as g, sum(p.followers_lost) as l
              from wh.social_post_daily p
              where p.connection_id = a.connection_id and p.date = a.date) p
            where (a.video_views, a.watch_minutes, a.followers_gained, a.followers_lost)
              is distinct from (p.v, p.m, p.g, p.l)) as off,
          (select count(*)::int from wh.social_account_daily a
            cross join lateral (
              select sum(t.video_views) as v, sum(t.watch_minutes) as m
              from wh.social_traffic_daily t
              where t.connection_id = a.connection_id and t.date = a.date) t
            where (a.video_views, a.watch_minutes) is distinct from (t.v, t.m)) as "trafficOff"
      `),
    );
    const [row] = rows.rows;
    expect(row).toEqual({
      zones: ["America/Los_Angeles"],
      currency: null,
      days: data.streams["youtube/channel_daily"].filter((r) => inRange(r.date)).length,
      off: 0,
      trafficOff: 0,
    });
  });

  it("loads every order placed in range, and every sale line of those orders to the cent", async () => {
    const t = await totals();
    expect(t?.orders).toBe(orderIds.size);
    const expected = data.streams["shopify/sales"]
      .filter((r) => orderIds.has(r.orderId))
      .reduce((n, r) => n + cents(r.totalAmount), 0);
    expect(cents(t?.sales ?? "0")).toBe(expected);
  });

  it("loads ad spend from Google micros and Meta decimals to the cent", async () => {
    const google = data.streams["google-ads/campaign_performance_daily"]
      .filter((r) => inRange(r.date))
      .reduce((n, r) => n + Number(BigInt(r.costMicros) / 10_000n), 0);
    const meta = data.streams["meta-ads/campaign_insights_daily"]
      .filter((r) => inRange(r.date))
      .reduce((n, r) => n + cents(r.spend), 0);
    expect(cents((await totals())?.spend ?? "0")).toBe(google + meta);
  });

  it("turns each campaign and flow with rows into one unassigned effort, once", async () => {
    const counts = () =>
      c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
        tx
          .select({
            channel: efforts.channel,
            n: sql<number>`count(*)::int`,
            unassigned: sql<number>`count(*) filter (where ${efforts.engagementId} is null)::int`,
          })
          .from(efforts)
          .groupBy(efforts.channel)
          .orderBy(efforts.channel),
      );
    const ids = (rows: { campaignId: string; date: string }[]) =>
      new Set(rows.filter((r) => inRange(r.date)).map((r) => r.campaignId)).size;
    const emails = new Set(
      data.streams["klaviyo/campaign_performance_daily"]
        .filter((r) => inRange(r.date))
        .map((r) => r.campaignId),
    ).size;
    const flows = new Set(data.streams["klaviyo/flow_performance_daily"].map((r) => r.flowId)).size;
    const paidSearch = ids(data.streams["google-ads/campaign_performance_daily"]);
    const paidSocial = ids(data.streams["meta-ads/campaign_insights_daily"]);
    // Every demo campaign and flow sends more email than SMS, so each one is an email effort.
    const before = await counts();
    expect(before).toEqual([
      { channel: "email", n: emails + flows, unassigned: emails + flows },
      { channel: "paid_search", n: paidSearch, unassigned: paidSearch },
      { channel: "paid_social", n: paidSocial, unassigned: paidSocial },
    ]);
    // A person assigns one to an engagement; a reload keeps the effort and its engagement.
    const engagement = randomUUID();
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.insert(engagements).values({
        workspaceId: DEMO_WORKSPACE.id,
        id: engagement,
        brandId: DEMO_BRAND_ID,
        name: "Spring",
      }),
    );
    const [brand] = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.select({ id: efforts.id }).from(efforts).where(eq(efforts.name, "Search | Brand")),
    );
    if (!brand) throw new Error("no effort for the brand campaign");
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.update(efforts).set({ engagementId: engagement }).where(eq(efforts.id, brand.id)),
    );
    await loadDemo(c, { from: FROM, to: TO });
    const after = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx
        .select({ id: efforts.id, engagementId: efforts.engagementId })
        .from(efforts)
        .where(eq(efforts.name, "Search | Brand")),
    );
    expect(after).toEqual([{ id: brand.id, engagementId: engagement }]);
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.update(efforts).set({ engagementId: null }).where(eq(efforts.id, brand.id)),
    );
    expect(await counts()).toEqual(before);
  }, 300_000);

  it("dates each platform's rows in its own zone", async () => {
    const zones = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.selectDistinct({ tz: searchDeviceDaily.sourceTz }).from(searchDeviceDaily),
    );
    expect(zones).toEqual([{ tz: "America/Los_Angeles" }]);
  });

  it("makes an invented lookup naming the funnel's GA4 events, once", async () => {
    const read = () =>
      c.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
        const [lookup] = (await listLookups(tx, DEMO_BRAND_ID)).filter(
          (l) => l.key === "funnel_step",
        );
        return lookup
          ? { ...lookup, entries: (await listLookupEntries(tx, lookup.id)).length }
          : null;
      });
    const made = await read();
    expect(made).toMatchObject({ source: "ga4", dimension: "web.event_name", entries: 5 });
    // A team's edit survives a reload: the demo never makes it again.
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      updateLookup(tx, made?.id ?? "", { label: "Steps", fallback: { kind: "raw" } }, [], null),
    );
    await createDemoLookup(c);
    expect(await read()).toMatchObject({ label: "Steps", entries: 0 });
  }, 300_000);

  it("makes invented custom metrics and a calculated blend, once, which answer with the flag on and are kept with it off", async () => {
    const read = () =>
      c.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => ({
        metrics: (await listCustomMetrics(tx, DEMO_BRAND_ID, { archived: true })).map((m) => [
          m.queryKey,
          m.definition.kind,
        ]),
        blends: (await listBlends(tx, DEMO_BRAND_ID, { archived: true })).map((b) => [
          b.key,
          b.definition.kind,
          b.unit,
        ]),
      }));
    const made = await read();
    expect(made.metrics).toEqual([
      ["metric.brand_search_share@google-ads", "calculated"],
      ["metric.brand_search_spend@google-ads", "filtered"],
      ["metric.meta_cost_per_click@meta-ads", "calculated"],
    ]);
    expect(made.blends).toEqual([["paid_cost_per_order", "calculated", "currency"]]);
    // Made once: a second run makes nothing new.
    await createDemoCustomMetrics(c);
    expect(await read()).toEqual(made);

    const ask = (customMetrics: boolean) =>
      c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
        runQuery(
          tx,
          {
            brand_id: DEMO_BRAND_ID,
            metrics: [
              "metric.brand_search_spend@google-ads",
              "metric.brand_search_share@google-ads",
              "metric.meta_cost_per_click@meta-ads",
              "blend.paid_cost_per_order",
            ],
            from: FROM,
            to: TO,
            granularity: "total",
          },
          { sourcedMetrics: true, customMetrics, now: new Date("2026-03-15T12:00:00Z") },
        ),
      );
    const answer = await ask(true);
    const values = answer.rows[0]?.values ?? {};
    // The demo's "Search | Brand" campaign is some of Google Ads' spend, never all of it.
    const share = Number(values["metric.brand_search_share@google-ads"]);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(100);
    expect(Number(values["metric.meta_cost_per_click@meta-ads"])).toBeGreaterThan(0);
    expect(Number(values["blend.paid_cost_per_order"])).toBeGreaterThan(0);
    expect(Object.keys(answer.rows[0]?.parts?.["blend.paid_cost_per_order"] ?? {})).toEqual([
      "spend@google-ads",
      "spend@meta-ads",
      "orders@shopify",
    ]);
    // With the flag off they're kept, and their keys refused until it's on again.
    vi.stubEnv("BACKCAST_CUSTOM_METRICS", "off");
    await expect(ask(false)).rejects.toThrow(/aren't turned on/);
    await createDemoCustomMetrics(c);
    expect(await read()).toEqual(made);
    vi.unstubAllEnvs();
  }, 300_000);

  it("changes nothing when loaded again", async () => {
    const before = await totals();
    expect(await loadDemo(c, { from: FROM, to: TO })).toBe(loaded);
    expect(await totals()).toEqual(before);
  }, 300_000);

  it("keeps the demo in its own workspace", async () => {
    const other = randomUUID();
    await c.tenant.withWorkspace(other, (tx) =>
      tx.insert(workspaces).values({ id: other, name: "other", slug: "other" }),
    );
    const seen = await c.tenant.withWorkspace(other, (tx) =>
      tx.select({ n: sql<number>`count(*)::int` }).from(shopifySales),
    );
    expect(seen).toEqual([{ n: 0 }]);
    const states = await c.tenant.withWorkspace(other, (tx) => tx.select().from(syncState));
    expect(states).toEqual([]);
  });

  it("includes returns in range on orders placed before it", async () => {
    const placed = new Map(data.streams["shopify/orders"].map((o) => [o.orderId, o.date]));
    const returns = data.streams["shopify/sales"].filter(
      (r) => r.actionType === "RETURN" && inRange(r.date),
    );
    // Some of the range's returns are on December orders, placed before the range.
    expect(returns.filter((r) => (placed.get(r.orderId) ?? "") < FROM).length).toBeGreaterThan(0);
    const loadedReturns = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(shopifySales)
        .where(sql`action_type = 'return' and report_date between ${FROM} and ${TO}`),
    );
    expect(loadedReturns).toEqual([{ n: returns.length }]);
  });

  it("refuses a range outside the demo year, backwards, or not a date", async () => {
    await expect(loadDemo(c, { from: "2024-01-01", to: "2024-01-31" })).rejects.toThrow(/outside/);
    await expect(loadDemo(c, { from: "2026-03-01", to: "2026-02-01" })).rejects.toThrow(
      /backwards/,
    );
    await expect(loadDemo(c, { from: "2026-02-30", to: "2026-03-31" })).rejects.toThrow();
  });

  it("says so when another workspace has taken the demo's slug", async () => {
    const fresh = await migratedDatabase("backcast_demo_slug");
    const conn = connect(fresh.appUrl, { max: 2 });
    try {
      const squatter = randomUUID();
      await conn.tenant.withWorkspace(squatter, (tx) =>
        tx.insert(workspaces).values({ id: squatter, name: "Mine", slug: DEMO_WORKSPACE.slug }),
      );
      await expect(loadDemo(conn, { from: FROM, to: "2026-01-02" })).rejects.toThrow(/slug "demo"/);
    } finally {
      await conn.close();
      await fresh.drop();
    }
  });

  it("records each stream as synced, and counts as loaded only over the whole year", async () => {
    const states = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.select().from(syncState),
    );
    expect(states).toHaveLength(Object.keys(data.streams).length);
    for (const s of states) {
      expect(s).toMatchObject({ status: "ok", backfilledFrom: FROM, lastFullAt: null });
    }
    // Two months is not the demo.
    expect(await demoLoaded(c)).toBe(false);
    // Nor is a load from the first day that stops short of the last.
    await loadDemo(c, { from: DEMO_FROM, to: "2025-12-02" });
    expect(await demoLoaded(c)).toBe(false);
    // What a full load writes.
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.update(syncState).set({ backfilledFrom: DEMO_FROM, lastFullAt: new Date() }),
    );
    expect(await demoLoaded(c)).toBe(true);
    // Nor is a demo whose campaigns aren't efforts yet (loaded before discovery, or discovery
    // failed): the next load makes them.
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.delete(effortLinks).where(eq(effortLinks.objectType, "ad_campaign")),
    );
    expect(await demoLoaded(c)).toBe(false);
    // A later partial load never moves backfilled_from forward.
    await loadDemo(c, { from: "2026-02-01", to: "2026-02-02" });
    expect(await demoLoaded(c)).toBe(true);
    // A stream that never finished means the demo isn't loaded.
    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      tx.delete(syncState).where(sql`stream = 'sales'`),
    );
    expect(await demoLoaded(c)).toBe(false);
  }, 300_000);

  it("stops at its next step once its signal is aborted", async () => {
    const given = new AbortController();
    const lines: string[] = [];
    await expect(
      loadDemo(c, {
        from: FROM,
        to: TO,
        signal: given.signal,
        log: (line) => {
          lines.push(line);
          given.abort(new Error("job expired"));
        },
      }),
    ).rejects.toThrow("job expired");
    expect(lines).toHaveLength(1);
  }, 300_000);
});
