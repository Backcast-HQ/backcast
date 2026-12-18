// The query API's shape around queryMetrics: request schema, compared periods, and the response
// as the wire format says (ADR 0009).
import { randomUUID } from "node:crypto";
import {
  QUERY_GRANULARITIES,
  QUERY_REVENUE_BASES,
  QUERY_REVENUE_SCOPES,
  QueryRequest,
  QueryResponse,
} from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  shopifySales,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  comparePeriods,
  GRANULARITIES,
  REVENUE_BASES,
  REVENUE_SCOPES,
  runQuery,
} from "../src/index.ts";

describe("comparePeriods", () => {
  it("moves every period back by the days reported, so rows line up", () => {
    expect(
      comparePeriods(
        [
          { from: "2026-03-02", to: "2026-03-08" },
          { from: "2026-03-09", to: "2026-03-11" },
        ],
        "previous_period",
      ),
    ).toEqual([
      { from: "2026-02-20", to: "2026-02-26" },
      { from: "2026-02-27", to: "2026-03-01" },
    ]);
    // A range that isn't whole months still moves back by its days.
    expect(comparePeriods([{ from: "2026-03-05", to: "2026-03-31" }], "previous_period")).toEqual([
      { from: "2026-02-06", to: "2026-03-04" },
    ]);
  });

  it("compares whole calendar months with the months just before", () => {
    const one = (from: string, to: string) => comparePeriods([{ from, to }], "previous_period")[0];
    // 31 days against 28, 30 against 31, 31 against 30.
    expect(one("2026-03-01", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(one("2026-04-01", "2026-04-30")).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(one("2026-10-01", "2026-10-31")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    // A leap February, and across a year.
    expect(one("2028-03-01", "2028-03-31")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(one("2027-01-01", "2027-01-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    // A quarter against the quarter before.
    expect(one("2026-01-01", "2026-03-31")).toEqual({ from: "2025-10-01", to: "2025-12-31" });
  });

  it("moves month rows to whole months, and day rows to the same day", () => {
    expect(
      comparePeriods(
        [
          { from: "2026-01-01", to: "2026-01-31" },
          { from: "2026-02-01", to: "2026-02-28" },
          { from: "2026-03-01", to: "2026-03-31" },
        ],
        "previous_period",
      ),
    ).toEqual([
      { from: "2025-10-01", to: "2025-10-31" },
      { from: "2025-11-01", to: "2025-11-30" },
      { from: "2025-12-01", to: "2025-12-31" },
    ]);
    // March's days against February's: the same day, and February's last for the 29th to 31st.
    const march = Array.from({ length: 31 }, (_, i) => {
      const day = `2026-03-${String(i + 1).padStart(2, "0")}`;
      return { from: day, to: day };
    });
    const shifted = comparePeriods(march, "previous_period");
    expect(shifted[0]).toEqual({ from: "2026-02-01", to: "2026-02-01" });
    expect(shifted[27]).toEqual({ from: "2026-02-28", to: "2026-02-28" });
    expect(shifted[30]).toEqual({ from: "2026-02-28", to: "2026-02-28" });
  });

  it("covers the compared months whole at every granularity", () => {
    const days = (month: string, n: number) =>
      Array.from({ length: n }, (_, i) => {
        const day = `${month}-${String(i + 1).padStart(2, "0")}`;
        return { from: day, to: day };
      });
    // April by day: the last row takes March 30 and 31, so March 31 isn't left out.
    const april = comparePeriods(days("2026-04", 30), "previous_period");
    expect(april[0]).toEqual({ from: "2026-03-01", to: "2026-03-01" });
    expect(april.at(-1)).toEqual({ from: "2026-03-30", to: "2026-03-31" });
    // February by day against January: the 28th takes January 28 to 31.
    const february = comparePeriods(days("2026-02", 28), "previous_period");
    expect(february.at(-1)).toEqual({ from: "2026-01-28", to: "2026-01-31" });
    // A leap February a year later: the 28th takes the 28th and 29th of 2024.
    const leap = comparePeriods(days("2025-02", 28), "previous_year");
    expect(leap.at(-1)).toEqual({ from: "2024-02-28", to: "2024-02-29" });
    // Weeks over April end on March 31 too, as month and total rows do.
    const weeks = comparePeriods(
      [
        { from: "2026-04-01", to: "2026-04-05" },
        { from: "2026-04-27", to: "2026-04-30" },
      ],
      "previous_period",
    );
    expect(weeks.at(-1)).toEqual({ from: "2026-03-27", to: "2026-03-31" });
    expect(comparePeriods([{ from: "2026-04-01", to: "2026-04-30" }], "previous_period")).toEqual([
      { from: "2026-03-01", to: "2026-03-31" },
    ]);
  });

  it("compares with the same dates a year earlier, February 29 as the 28th", () => {
    expect(comparePeriods([{ from: "2026-03-02", to: "2026-03-08" }], "previous_year")).toEqual([
      { from: "2025-03-02", to: "2025-03-08" },
    ]);
    expect(comparePeriods([{ from: "2028-02-01", to: "2028-02-29" }], "previous_year")).toEqual([
      { from: "2027-02-01", to: "2027-02-28" },
    ]); // Whole months: the same calendar months, so a February is all of the other February.
    expect(comparePeriods([{ from: "2029-02-01", to: "2029-02-28" }], "previous_year")).toEqual([
      { from: "2028-02-01", to: "2028-02-29" },
    ]);
    expect(comparePeriods([{ from: "2026-10-01", to: "2026-10-31" }], "previous_year")).toEqual([
      { from: "2025-10-01", to: "2025-10-31" },
    ]);
    // Not whole months: the same dates, February 29 as the 28th.
    expect(comparePeriods([{ from: "2028-02-10", to: "2028-02-29" }], "previous_year")).toEqual([
      { from: "2027-02-10", to: "2027-02-28" },
    ]);
  });

  it("compares nothing when nothing is reported", () => {
    expect(comparePeriods([], "previous_year")).toEqual([]);
  });
});

describe("QueryRequest", () => {
  const ok = {
    brand_id: randomUUID(),
    metrics: ["spend"],
    from: "2026-03-01",
    to: "2026-03-31",
    granularity: "total",
  };

  it("takes the documented request, and any id Postgres stores", () => {
    expect(QueryRequest.parse({ ...ok, compare: "previous_year" })).toMatchObject(ok);
    const seeded = { ...ok, brand_id: "00000000-0000-0000-0000-000000000001" };
    expect(QueryRequest.safeParse(seeded).success).toBe(true);
  });

  it("refuses what it doesn't document", () => {
    for (const bad of [
      { ...ok, metrics: [] },
      { ...ok, from: "2026-02-30" },
      { ...ok, from: "2026-04-01" },
      { ...ok, granularity: "quarter" },
      { ...ok, compare: "last_week" },
      { ...ok, metrics: ["Spend; drop table"] },
      { ...ok, extra: 1 },
      { ...ok, metrics: ["spend", "spend"] },
      { ...ok, from: "1999-12-31" },
      { ...ok, from: "2020-01-01", to: "2026-01-01" },
      { ...ok, brand_id: "not-an-id" },
    ]) {
      expect(QueryRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("runQuery", () => {
  const A = randomUUID();
  const B = randomUUID();
  const brand = randomUUID();
  const brandB = randomUUID();
  const google = randomUUID();
  const shop = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const now = new Date("2026-04-10T12:00:00Z");
  const query = (over: Partial<QueryRequest> = {}) =>
    c.tenant.withWorkspace(A, (tx) =>
      runQuery(
        tx,
        QueryRequest.parse({
          brand_id: brand,
          metrics: ["spend@google-ads", "ctr@google-ads"],
          from: "2026-03-01",
          to: "2026-03-31",
          granularity: "total",
          ...over,
        }),
        { now },
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_api");
    c = connect(db.appUrl, { max: 2 });
    const run = randomUUID();
    const day = (date: string, spend: string, currency = "USD") => ({
      workspaceId: A,
      connectionId: google,
      date,
      campaignId: "c1",
      sourceTz: "UTC",
      currency,
      impressions: 1000,
      clicks: 10,
      spend,
      runId: run,
    });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "a" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: A,
        id: google,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: "1",
        name: "Google",
      });
      await tx.insert(connections).values({
        workspaceId: A,
        id: shop,
        brandId: brand,
        provider: "shopify",
        externalAccountId: "shop",
        name: "Shop",
      });
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2025-03-01', '2026-03-31')`,
      );
      await tx.execute(
        sql`select ensure_month_partitions('wh.shopify_sales'::regclass, '2026-02-01', '2026-03-31')`,
      );
      // A $100 sale with $20 off in each month: net 80, gross 100.
      const sale = (saleId: string, reportDate: string) => ({
        workspaceId: A,
        connectionId: shop,
        reportDate,
        saleId,
        orderId: saleId,
        happenedAt: new Date(`${reportDate}T12:00:00Z`),
        reportTz: "UTC",
        currency: "USD",
        actionType: "order",
        lineType: "product",
        quantity: 1,
        totalAmount: "80",
        totalDiscountBeforeTaxes: "20",
        totalTax: "0",
        runId: run,
      });
      await tx.insert(shopifySales).values([sale("s1", "2026-02-10"), sale("s2", "2026-03-10")]);
      await tx.insert(adCampaignDaily).values([
        day("2026-02-10", "50.00"),
        day("2026-03-10", "100.00"),
        // No EUR rate is loaded, so the compared year warns and shows no value.
        day("2025-03-10", "25.00", "EUR"),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "b" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: brandB,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers in the wire format, values as decimal strings", async () => {
    const res = QueryResponse.parse(await query());
    expect(res.rows).toEqual([
      {
        from: "2026-03-01",
        to: "2026-03-31",
        values: { "spend@google-ads": "100", "ctr@google-ads": "1" },
      },
    ]);
    expect(res.compare_rows).toBeUndefined();
    expect(res.meta).toMatchObject({
      currency: "USD",
      time_zone: "UTC",
      complete_through: "2026-03-31",
      warnings: [],
    });
  });

  it("compares with the previous period or year, and says which days", async () => {
    const prev = QueryResponse.parse(await query({ compare: "previous_period" }));
    // March is whole months, so it compares with all of February (ADR 0009, amended).
    expect(prev.meta.compare_range).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(prev.compare_rows?.[0]?.values["spend@google-ads"]).toBe("50");
    const year = QueryResponse.parse(await query({ compare: "previous_year" }));
    expect(year.compare_rows?.[0]?.values["spend@google-ads"]).toBeNull();
    // The compared year's own warning is kept apart from the current period's, in snake_case.
    expect(year.meta.warnings).toEqual([]);
    expect(year.meta.compare_warnings).toEqual([
      { code: "missing_fx_rate", currency: "EUR", date: "2025-03-10" },
    ]);
  });

  it("lines compared rows up with the rows, period for period", async () => {
    for (const granularity of ["day", "week", "month"] as const) {
      for (const compare of ["previous_period", "previous_year"] as const) {
        const res = await query({ from: "2026-03-02", to: "2026-03-31", granularity, compare });
        const days = (p: { from: string; to: string }) =>
          (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 + 1;
        expect(res.compare_rows?.length, `${granularity} ${compare}`).toBe(res.rows.length);
        res.rows.forEach((row, i) => {
          const compared = res.compare_rows?.[i];
          expect(compared && days(compared), `${granularity} ${compare} ${i}`).toBe(days(row));
        });
      }
    }
  });

  it("never answers for another workspace's brand", async () => {
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        runQuery(
          tx,
          QueryRequest.parse({
            brand_id: brand,
            metrics: ["spend@google-ads"],
            from: "2026-03-01",
            to: "2026-03-31",
            granularity: "total",
            compare: "previous_year",
          }),
          { now },
        ),
      ),
    ).rejects.toThrow(/not found/);
    // B's own brand, with no data of its own, sees none of A's.
    const res = await c.tenant.withWorkspace(B, (tx) =>
      runQuery(
        tx,
        QueryRequest.parse({
          brand_id: brandB,
          metrics: ["spend@google-ads"],
          from: "2026-03-01",
          to: "2026-03-31",
          granularity: "total",
          compare: "previous_year",
        }),
        { now },
      ),
    );
    expect(res.rows[0]?.values["spend@google-ads"]).toBeNull();
    expect(res.compare_rows?.[0]?.values["spend@google-ads"]).toBeNull();
  });

  it("compares only the days reported, and nothing when none are", async () => {
    const partial = await query({
      from: "2026-04-01",
      to: "2026-04-30",
      compare: "previous_period",
    });
    expect(partial.meta.complete_through).toBe("2026-04-09");
    expect(partial.meta.compare_range).toEqual({ from: "2026-03-23", to: "2026-03-31" });
    expect(partial.compare_rows?.[0]).toMatchObject({ from: "2026-03-23", to: "2026-03-31" });
    const none = await query({ from: "2026-04-10", to: "2026-04-30", compare: "previous_year" });
    expect(none.compare_rows).toEqual([]);
    expect(none.meta.compare_range).toBeUndefined();
  });

  it("says, in snake_case, when data retention removed a compared period's days", async () => {
    // 13 months on April 10, 2026 keeps April 2025 on, so March 2025 is gone.
    vi.stubEnv("BACKCAST_WH_RETENTION_MONTHS", "13");
    try {
      const year = QueryResponse.parse(await query({ compare: "previous_year" }));
      expect(year.meta.warnings).toEqual([]);
      expect(year.meta.compare_warnings).toContainEqual({
        code: "data_retention",
        months: 13,
        removed_before: "2025-04-01",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reaches the query and its comparison", async () => {
    const net = await query({ metrics: ["revenue@shopify"], compare: "previous_period" });
    const gross = await query({
      metrics: ["revenue@shopify"],
      revenue_basis: "gross",
      compare: "previous_period",
    });
    expect(net.rows[0]?.values["revenue@shopify"]).toBe("80");
    expect(gross.rows[0]?.values["revenue@shopify"]).toBe("100");
    expect(gross.compare_rows?.[0]?.values["revenue@shopify"]).toBe("100");
  });
});

describe("the wire's enums", () => {
  it("match the semantic layer's", () => {
    expect([...QUERY_GRANULARITIES]).toEqual([...GRANULARITIES]);
    expect([...QUERY_REVENUE_SCOPES]).toEqual([...REVENUE_SCOPES]);
    expect([...QUERY_REVENUE_BASES]).toEqual([...REVENUE_BASES]);
  });
});
