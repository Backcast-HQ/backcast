// conversionBreakdown against a real database: which accounts and actions, Meta's overlapping
// types, Google's headline, FX per day, complete days, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adConversionActionDaily,
  adConversionActions,
  brands,
  connect,
  connections,
  setPurchaseActions,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conversionBreakdown, queryMetrics, QueryError } from "../src/index.ts";
import { isAddable } from "../src/conversions.ts";

describe("which conversion actions add up", () => {
  it("adds every Google and LinkedIn action, and only the classified types elsewhere", () => {
    expect(isAddable("google-ads", "DEFAULT")).toBe(true);
    // Website conversions happen on the site, Lead Gen Form leads on LinkedIn: never the same one.
    expect(isAddable("linkedin-ads", "DEFAULT")).toBe(true);
    expect(isAddable("linkedin-ads", "SUBMIT_LEAD_FORM")).toBe(true);
    // Each Choozle pixel, post-click and post-view, is its own count.
    expect(isAddable("choozle", "DEFAULT")).toBe(true);
    expect(isAddable("meta-ads", "PURCHASE")).toBe(true);
    expect(isAddable("meta-ads", "DEFAULT")).toBe(false);
    // TikTok's optimization events repeat its purchases.
    expect(isAddable("tiktok-ads", "DEFAULT")).toBe(false);
  });
});

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID(); // in workspace B
const conn = {
  google: randomUUID(),
  meta: randomUUID(),
  hidden: randomUUID(),
  ga4: randomUUID(),
  other: randomUUID(),
};
const run = randomUUID();
const NOW = new Date("2026-03-10T12:00:00Z");

const action = (
  workspaceId: string,
  connectionId: string,
  date: string,
  actionId: string,
  actionCategory: string,
  conversions: string,
  value: string,
  currency = "USD",
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "c1",
  actionId,
  actionCategory,
  sourceTz: "America/New_York",
  currency,
  conversions,
  conversionsValue: value,
  runId: run,
});

const campaign = (
  workspaceId: string,
  connectionId: string,
  date: string,
  conversions: string,
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "c1",
  sourceTz: "America/New_York",
  currency: "USD",
  impressions: 100,
  clicks: 10,
  spend: "10",
  conversions,
  conversionsValue: String(Number(conversions) * 100),
  runId: run,
});

describe.runIf(adminUrl)("conversionBreakdown", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const read = (from = "2026-03-02", to = "2026-03-03", brandId: string = brand) =>
    inA((tx) => conversionBreakdown(tx, { brandId, from, to, now: NOW }));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_conversions");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query(`insert into wh.fx_rates values
        ('2026-03-02', 'EUR', 'USD', 1.1, 'ecb')`);
    } finally {
      await admin.end();
    }
    const link = (ws: string, id: string, brandId: string, provider: string, inReports = true) => ({
      workspaceId: ws,
      id,
      brandId,
      provider,
      externalAccountId: id,
      name: `${provider} account`,
      inReports,
    });
    const seed = async (tx: ScopedTx) => {
      for (const table of ["wh.ad_campaign_daily", "wh.ad_conversion_action_daily"]) {
        await tx.execute(
          sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
    };
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx
        .insert(connections)
        .values([
          link(A, conn.google, brand, "google-ads"),
          link(A, conn.meta, brand, "meta-ads"),
          link(A, conn.hidden, brand, "google-ads", false),
          link(A, conn.ga4, brand, "ga4"),
        ]);
      await seed(tx);
      await tx.insert(adConversionActions).values({
        workspaceId: A,
        connectionId: conn.google,
        actionId: "g/101",
        name: "Website purchase",
      });
      await tx.insert(adConversionActionDaily).values([
        action(A, conn.google, "2026-03-02", "g/101", "PURCHASE", "3", "300"),
        action(A, conn.google, "2026-03-02", "g/102", "ADD_TO_CART", "10", "0"),
        action(A, conn.google, "2026-03-03", "g/101", "PURCHASE", "2.5", "250"),
        // Meta: the deduplicated purchase and the pixel's view of the same purchases.
        action(A, conn.meta, "2026-03-02", "omni_purchase", "PURCHASE", "4", "40", "EUR"),
        action(
          A,
          conn.meta,
          "2026-03-02",
          "offsite_conversion.fb_pixel_purchase",
          "DEFAULT",
          "4",
          "40",
          "EUR",
        ),
        // No EUR rate on this day.
        action(A, conn.meta, "2026-03-04", "omni_purchase", "PURCHASE", "1", "10", "EUR"),
        // Nor on this one: the warning still names the first.
        action(A, conn.meta, "2026-03-05", "omni_purchase", "PURCHASE", "1", "10", "EUR"),
        // Not in reports: never counted.
        action(A, conn.hidden, "2026-03-02", "g/101", "PURCHASE", "999", "999"),
        // Yesterday or later: not complete yet.
        action(A, conn.google, "2026-03-09", "g/101", "PURCHASE", "7", "700"),
      ]);
      await tx.insert(adCampaignDaily).values([
        campaign(A, conn.google, "2026-03-02", "3"),
        campaign(A, conn.google, "2026-03-03", "2.5"),
        // Google spent and recorded no conversion.
        campaign(A, conn.google, "2026-03-04", "0"),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: otherBrand,
        name: "other",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(link(B, conn.other, otherBrand, "google-ads"));
      await seed(tx);
      await tx
        .insert(adConversionActionDaily)
        .values(action(B, conn.other, "2026-03-02", "g/101", "PURCHASE", "50", "5000"));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists each Google action with its category, count and value, against Google's headline", async () => {
    const result = await read();
    expect(result).toMatchObject({ currency: "USD", completeThrough: "2026-03-03", warnings: [] });
    expect(result.sources.map((s) => s.provider)).toEqual(["google-ads", "meta-ads"]);
    const google = result.sources[0];
    expect(google?.actions).toEqual([
      {
        actionId: "g/102",
        name: "g/102",
        category: "ADD_TO_CART",
        conversions: "10",
        value: "0",
        addable: true,
      },
      {
        actionId: "g/101",
        name: "Website purchase",
        category: "PURCHASE",
        conversions: "5.5",
        value: "550",
        addable: true,
      },
    ]);
    expect(google?.total).toEqual({ conversions: "15.5", value: "550" });
    expect(google?.headline).toEqual({ conversions: "5.5", value: "550" });
  });

  it("adds up only Meta's deduplicated types, converted on each day's rate", async () => {
    const meta = (await read()).sources[1];
    expect(meta?.headline).toBeNull();
    expect(meta?.actions.map((a) => [a.actionId, a.addable, a.value])).toEqual([
      ["omni_purchase", true, "44"],
      ["offsite_conversion.fb_pixel_purchase", false, "44"],
    ]);
    expect(meta?.total).toEqual({ conversions: "4", value: "44" });
  });

  it("gives no value, and says so, when a day's amount has no exchange rate", async () => {
    const result = await read("2026-03-02", "2026-03-05");
    expect(result.warnings).toEqual([
      { code: "missing_fx_rate", currency: "EUR", date: "2026-03-04" },
    ]);
    const meta = result.sources[1];
    expect(meta?.actions[0]).toMatchObject({ conversions: "6", value: null });
    expect(meta?.total.value).toBeNull();
  });

  it("reads complete days only", async () => {
    const result = await read("2026-03-02", "2026-03-31");
    expect(result.completeThrough).toBe("2026-03-09");
    const range = await read("2026-03-10", "2026-03-31");
    expect(range.sources).toEqual([]);
  });

  it("never reads another workspace's brand or rows", async () => {
    await expect(read("2026-03-02", "2026-03-03", otherBrand)).rejects.toMatchObject({
      reason: "not_found",
    });
    const mine = await read();
    expect(mine.sources.flatMap((s) => s.actions).some((a) => a.conversions === "50")).toBe(false);
    const theirs = await c.tenant.withWorkspace(B, (tx) =>
      conversionBreakdown(tx, {
        brandId: otherBrand,
        from: "2026-03-02",
        to: "2026-03-03",
        now: NOW,
      }),
    );
    expect(theirs.sources).toHaveLength(1);
    expect(theirs.sources[0]?.total.conversions).toBe("50");
  });

  it("refuses a malformed brand id", async () => {
    await expect(read("2026-03-02", "2026-03-03", "nope")).rejects.toBeInstanceOf(QueryError);
  });

  describe("attributed orders and revenue (ADR 0016)", () => {
    const choose = (actions: { connectionId: string; actionId: string }[]) =>
      inA((tx) => setPurchaseActions(tx, brand, actions));
    const attributed = (granularity: "total" | "day" = "total", to = "2026-03-03") =>
      inA((tx) =>
        queryMetrics(tx, {
          brandId: brand,
          metrics: ["orders", "revenue", "spend"],
          from: "2026-03-02",
          to,
          granularity,
          revenueScope: "attributed",
          now: NOW,
        }),
      );

    it("have no source until the brand chooses its purchase actions", async () => {
      await choose([]);
      const result = await attributed();
      expect(result.rows[0]?.values).toMatchObject({ orders: null, revenue: null, spend: "20" });
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "unbound_metric", metric: "orders" }),
      );
    });

    it("count only the chosen actions, each once, converted per day", async () => {
      await choose([{ connectionId: conn.google, actionId: "g/101" }]);
      const google = await attributed();
      expect(google.rows[0]?.values).toMatchObject({ orders: "5.5", revenue: "550" });
      expect(google.warnings).toEqual([]);

      await choose([
        { connectionId: conn.google, actionId: "g/101" },
        { connectionId: conn.meta, actionId: "omni_purchase" },
      ]);
      const both = await attributed();
      expect(both.rows[0]?.values).toMatchObject({ orders: "9.5", revenue: "594" });
      // Each platform credits itself, so the sum across them overlaps.
      expect(both.warnings).toEqual(
        expect.arrayContaining([
          { code: "attribution_overlap", metric: "orders", providers: ["google-ads", "meta-ads"] },
          { code: "attribution_overlap", metric: "revenue", providers: ["google-ads", "meta-ads"] },
        ]),
      );
    });

    it("are 0 on a day the chosen accounts reported without a chosen action, and no data without one", async () => {
      await choose([{ connectionId: conn.google, actionId: "g/101" }]);
      const google = await attributed("day", "2026-03-05");
      expect(google.rows.map((r) => [r.from, r.values.orders])).toEqual([
        ["2026-03-02", "3"],
        ["2026-03-03", "2.5"],
        // Google spent and recorded no purchase.
        ["2026-03-04", "0"],
        // Only Meta has rows, and none of its actions is chosen.
        ["2026-03-05", null],
      ]);
      await choose([{ connectionId: conn.meta, actionId: "omni_purchase" }]);
      const meta = await attributed("day", "2026-03-06");
      expect(meta.rows.map((r) => [r.from, r.values.orders])).toEqual([
        ["2026-03-02", "4"],
        // Google spent, but no Meta action was chosen from Google: no data from Meta.
        ["2026-03-03", null],
        ["2026-03-04", "1"],
        ["2026-03-05", "1"],
        ["2026-03-06", null],
      ]);
    });

    it("never count an action on a connection out of reports", async () => {
      await choose([
        { connectionId: conn.google, actionId: "g/101" },
        { connectionId: conn.hidden, actionId: "g/101" },
      ]);
      const result = await attributed();
      expect(result.rows[0]?.values).toMatchObject({ orders: "5.5" });
      expect(result.warnings).toEqual([]);
      // Chosen only out of reports: no source, not 0.
      await choose([{ connectionId: conn.hidden, actionId: "g/101" }]);
      const hidden = await attributed();
      expect(hidden.rows[0]?.values).toMatchObject({ orders: null, revenue: null });
      expect(hidden.warnings).toContainEqual(
        expect.objectContaining({ code: "unbound_metric", metric: "orders" }),
      );
    });
  });
});
