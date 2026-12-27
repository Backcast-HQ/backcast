// A currency the reader names and a ratio's parts (ADR 0062), against a real database: amounts
// converted from what they're stored in at each day's rate, counts left alone, a missing rate said
// and never guessed, parts that are exactly what the ratio divides, and custom metrics converted
// only when their steps say what currency they're in.
import { randomUUID } from "node:crypto";
import type { CustomMetricInput, MetricNode, QueryRequest } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createCustomMetric,
  memberships,
  shopifyOrders,
  shopifySales,
  users,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkCustomMetric, QueryError, runQuery } from "../src/index.ts";

const ws = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const google = randomUUID();
const shop = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const spendOn = (date: string, currency: string, spend: string) => ({
  workspaceId: ws,
  connectionId: google,
  date,
  campaignId: `c-${currency}`,
  sourceTz: "UTC",
  currency,
  impressions: 1000,
  clicks: 40,
  spend,
  runId: run,
});

const number = (value: number): MetricNode => ({ kind: "number", value });
const metric = (key: string): MetricNode => ({ kind: "metric", key });
const calc = (op: "multiply" | "divide", left: MetricNode, right: MetricNode): MetricNode => ({
  kind: "calculated",
  op,
  left,
  right,
});
const custom = (
  key: string,
  unit: CustomMetricInput["unit"],
  definition: MetricNode,
): CustomMetricInput => ({ key, label: key, unit, direction: "neutral", definition });

describe.runIf(adminUrl)("a currency the reader names, and a ratio's parts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const ask = (
    metrics: string[],
    opts: { currency?: string; parts?: boolean } = {},
    request: Partial<QueryRequest> = {},
  ) =>
    c.tenant.withWorkspace(ws, (tx) =>
      runQuery(
        tx,
        {
          brand_id: brand,
          metrics,
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          ...request,
        },
        { now, ...opts },
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_currency");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(`insert into wh.fx_rates values
      ('2026-03-02', 'EUR', 'USD', 1.25, 'ecb'), ('2026-03-02', 'EUR', 'CAD', 1.5, 'ecb'),
      ('2026-03-03', 'EUR', 'USD', 1.6, 'ecb'), ('2026-03-03', 'EUR', 'CAD', 2, 'ecb')`);
    for (const table of ["ad_campaign_daily", "shopify_orders", "shopify_sales"]) {
      await admin.query(
        "select ensure_month_partitions($1::regclass, '2026-03-01', '2026-03-31')",
        [`wh.${table}`],
      );
    }
    await admin.end();
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha-currency" });
      await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          { id: google, provider: "google-ads" },
          { id: shop, provider: "shopify" },
        ].map((x) => ({
          workspaceId: ws,
          brandId: brand,
          externalAccountId: x.id,
          name: x.provider,
          accountTimeZone: "UTC",
          ...x,
        })),
      );
      await tx
        .insert(adCampaignDaily)
        .values([
          spendOn("2026-03-02", "USD", "10"),
          spendOn("2026-03-02", "EUR", "10"),
          spendOn("2026-03-03", "USD", "16"),
          spendOn("2026-03-05", "USD", "7"),
        ]);
      await tx.insert(shopifyOrders).values(
        ["o1", "o2", "o3"].map((orderId) => ({
          workspaceId: ws,
          connectionId: shop,
          reportDate: "2026-03-02",
          orderId,
          processedAt: new Date("2026-03-02T12:00:00Z"),
          reportTz: "UTC",
          currency: "USD",
          runId: run,
        })),
      );
      await tx.insert(shopifySales).values({
        workspaceId: ws,
        connectionId: shop,
        reportDate: "2026-03-02",
        saleId: "s1",
        orderId: "o1",
        happenedAt: new Date("2026-03-02T12:00:00Z"),
        reportTz: "UTC",
        currency: "USD",
        actionType: "order",
        lineType: "product",
        quantity: 1,
        totalAmount: "100",
        totalDiscountBeforeTaxes: "0",
        totalTax: "0",
        runId: run,
      });
      for (const m of [
        custom("marked_up", "currency", calc("multiply", metric("spend@google-ads"), number(1.2))),
        custom("order_costs", "currency", calc("multiply", metric("orders@shopify"), number(12.5))),
        custom(
          "mer",
          "ratio",
          calc("divide", metric("revenue@shopify"), metric("spend@google-ads")),
        ),
      ]) {
        await createCustomMetric(
          tx,
          { workspaceId: ws, brandId: brand, userId: user, metric: m },
          checkCustomMetric,
        );
      }
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("converts each amount from what it's stored in, at its own day's rate", async () => {
    // To CAD: 10 USD at 1.5/1.25 and 10 EUR at 1.5 on the 2nd, 16 USD at 2/1.6 on the 3rd.
    const cad = await ask(["spend@google-ads", "clicks@google-ads"], { currency: "CAD" });
    expect(cad.meta.currency).toBe("CAD");
    expect(cad.rows[0]?.values).toEqual({ "spend@google-ads": "47", "clicks@google-ads": "120" });
    // The brand's own currency answers as no currency does.
    const own = await ask(["spend@google-ads"]);
    expect(own.meta.currency).toBe("USD");
    expect(await ask(["spend@google-ads"], { currency: "USD" })).toEqual(own);
  });

  it("answers null and says so where a day has no rate, never a partial sum", async () => {
    const res = await ask(
      ["spend@google-ads", "clicks@google-ads", "cost_per_click@google-ads"],
      { currency: "CAD", parts: true },
      { to: "2026-03-05" },
    );
    expect(res.rows[0]?.values).toEqual({
      "spend@google-ads": null,
      "clicks@google-ads": "160",
      "cost_per_click@google-ads": null,
    });
    expect(res.rows[0]?.ratios).toEqual({
      "cost_per_click@google-ads": { numerator: null, denominator: null },
    });
    // Which nulls are for want of a rate, told apart from no data.
    expect(res.rows[0]?.unconverted).toEqual(["spend@google-ads", "cost_per_click@google-ads"]);
    expect(res.meta.warnings).toContainEqual({
      code: "missing_fx_rate",
      currency: "USD",
      date: "2026-03-05",
    });
  });

  it("refuses what isn't a currency code", async () => {
    await expect(ask(["spend@google-ads"], { currency: "cad" })).rejects.toThrow(QueryError);
  });

  it("gives a ratio's parts, converted first, that make its value", async () => {
    const res = await ask(
      ["cost_per_click@google-ads", "aov@shopify", "ctr@google-ads", "spend@google-ads"],
      { currency: "CAD", parts: true },
      { compare: "previous_period" },
    );
    const row = res.rows[0];
    // Only ratios have parts; a percentage's are before its times 100.
    expect(row?.ratios).toEqual({
      "cost_per_click@google-ads": { numerator: "47", denominator: "120" },
      "aov@shopify": { numerator: "120", denominator: "3" },
      "ctr@google-ads": { numerator: "120", denominator: "3000" },
    });
    expect(row?.values["aov@shopify"]).toBe("40");
    expect(row?.values["ctr@google-ads"]).toBe("4");
    // Days with nothing are no data, not zero.
    expect(res.compare_rows?.[0]?.ratios?.["ctr@google-ads"]).toEqual({
      numerator: null,
      denominator: null,
    });
    // Without asking, a row is as it was.
    expect((await ask(["ctr@google-ads"])).rows[0]).not.toHaveProperty("ratios");
  });

  it("gives a custom quotient's two sides, and converts what says its currency", async () => {
    const res = await ask(["metric.mer", "metric.marked_up@google-ads", "ctr@google-ads"], {
      currency: "CAD",
      parts: true,
    });
    expect(res.rows[0]?.ratios).toEqual({
      "metric.mer": { numerator: "120", denominator: "47" },
      "ctr@google-ads": { numerator: "120", denominator: "3000" },
    });
    expect(res.rows[0]?.values["metric.marked_up@google-ads"]).toBe("56.4");
  });

  it("refuses an amount made with a plain number in any currency but the brand's", async () => {
    const costs = "metric.order_costs@shopify";
    await expect(ask([costs], { currency: "CAD" })).rejects.toThrow(/can't be converted to CAD/);
    expect((await ask([costs], { currency: "USD" })).rows[0]?.values[costs]).toBe("37.5");
  });
});
