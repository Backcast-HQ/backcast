// Affiliate results (ADR 0056) through the semantic layer: Impact's actions, sales and commission
// counting pending and approved actions and never reversed ones, a day the connection synced with
// none as 0 and a day outside what it synced as no data, amounts converted from each row's
// currency, rates as ratios of sums, the affiliate. breakdowns with a partner's latest name, clicks
// with no source yet, nothing added to revenue or spend, and tenant isolation. Every name and
// number is made up.
import { randomUUID } from "node:crypto";
import {
  affiliateActionDaily,
  affiliatePartners,
  brands,
  connect,
  connections,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  metricSources,
  queryMetrics,
  querySourcedMetrics,
  sourcedKeyProblem,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const impactA = randomUUID();
const impactB = randomUUID();
const run = randomUUID();

const actions = (
  workspaceId: string,
  connectionId: string,
  date: string,
  over: Partial<typeof affiliateActionDaily.$inferInsert> = {},
): typeof affiliateActionDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  partnerId: "200001",
  state: "approved",
  currency: "USD",
  sourceTz: "America/Denver",
  actions: 2,
  saleAmount: "200",
  commission: "20",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("affiliate metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (
    workspaceId: string,
    brandId: string,
    q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>,
  ) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        from: "2026-03-02",
        to: "2026-03-06",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        ...q,
      }),
    );
  const totals = async (q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>) =>
    (await query(A, brandA, q)).rows[0]?.values;
  const by = async (dimension: string, metrics: string[]) => {
    const result = await query(A, brandA, { metrics, groupBy: dimension });
    return {
      rows: Object.fromEntries(
        result.rows.map((r) => [String(r.dimensions?.[dimension] ?? null), r.values]),
      ),
      warnings: result.warnings,
    };
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_affiliate");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query(`insert into wh.fx_rates values ('2026-03-04', 'CAD', 'USD', 0.75, 'ecb')`);
    } finally {
      await admin.end();
    }
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, impactA],
      [B, "bravo", brandB, impactB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "impact",
          externalAccountId: `IR${slug}000001`,
          name: `${slug} affiliates`,
        });
        await tx.execute(
          sql`select ensure_month_partitions('wh.affiliate_action_daily'::regclass, '2026-02-01', '2026-03-31')`,
        );
        // Synced from March 1 through March 5: a day in that range with no row is 0.
        await tx.insert(syncState).values({
          workspaceId: ws,
          connectionId: conn,
          stream: "affiliate_action_daily",
          backfilledFrom: "2026-03-01",
          completeThrough: "2026-03-05",
        });
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(affiliateActionDaily).values([
        actions(A, impactA, "2026-03-02"),
        actions(A, impactA, "2026-03-02", {
          state: "reversed",
          actions: 1,
          saleAmount: "90",
          commission: "9",
        }),
        actions(A, impactA, "2026-03-03", {
          partnerId: "200002",
          state: "pending",
          actions: 1,
          saleAmount: "100",
          commission: "5",
        }),
        // Only reversed on the 4th: the day reads 0, never the reversed sale.
        actions(A, impactA, "2026-03-04", {
          state: "reversed",
          actions: 1,
          saleAmount: "50",
          commission: "5",
        }),
        // A Canadian program's sale, converted at 0.75.
        actions(A, impactA, "2026-03-04", {
          partnerId: "200002",
          state: "pending",
          currency: "CAD",
          actions: 1,
          saleAmount: "80",
          commission: "8",
        }),
      ]);
      await tx.insert(affiliatePartners).values([
        {
          workspaceId: A,
          connectionId: impactA,
          partnerId: "200001",
          name: "Example Coupons",
          runId: run,
        },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(affiliateActionDaily)
        .values(actions(B, impactB, "2026-03-02", { actions: 99, saleAmount: "9999" })),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("asks every bound metric for as Impact's own, and never adds it to revenue or spend", () => {
    for (const key of [
      "affiliate_actions",
      "affiliate_sales",
      "affiliate_commission",
      "affiliate_commission_rate",
      "affiliate_return_on_commission",
    ]) {
      expect(metricSources(key), key).toEqual(["impact"]);
    }
    for (const key of ["revenue", "spend", "roas", "orders"]) {
      expect(metricSources(key), key).not.toContain("impact");
    }
  });

  it("counts pending and approved actions by day, 0 on a day synced with none, no data outside", async () => {
    const result = await query(A, brandA, {
      metrics: ["affiliate_actions@impact", "affiliate_sales@impact"],
      granularity: "day",
      from: "2026-02-27",
    });
    expect(result.completeThrough).toBe("2026-03-05");
    expect(
      Object.fromEntries(
        result.rows.map((r) => [
          r.from,
          [r.values["affiliate_actions@impact"], r.values["affiliate_sales@impact"]],
        ]),
      ),
    ).toEqual({
      "2026-02-27": [null, null],
      "2026-02-28": [null, null],
      "2026-03-01": ["0", "0"],
      "2026-03-02": ["2", "200"],
      "2026-03-03": ["1", "100"],
      "2026-03-04": ["1", "60"],
      "2026-03-05": ["0", "0"],
    });
  });

  it("computes the rates from the period's converted sums", async () => {
    expect(
      await totals({
        metrics: [
          "affiliate_actions@impact",
          "affiliate_sales@impact",
          "affiliate_commission@impact",
          "affiliate_commission_rate@impact",
          "affiliate_return_on_commission@impact",
        ],
      }),
    ).toEqual({
      "affiliate_actions@impact": "4",
      "affiliate_sales@impact": "360",
      "affiliate_commission@impact": "31",
      // 31 over 360, never the mean of the days' rates.
      "affiliate_commission_rate@impact": "8.611111111111111111111111111111111",
      "affiliate_return_on_commission@impact": "11.61290322580645161290322580645161",
    });
  });

  it("splits by partner, named by its latest name or else its id, and by state", async () => {
    const partner = await by("affiliate.partner", ["affiliate_sales@impact"]);
    expect(partner.rows).toEqual({
      "Example Coupons": { "affiliate_sales@impact": "200" },
      "200002": { "affiliate_sales@impact": "160" },
    });
    const state = await by("affiliate.state", ["affiliate_actions@impact"]);
    // Reversed actions never count, so no reversed group.
    expect(state.rows).toEqual({
      approved: { "affiliate_actions@impact": "2" },
      pending: { "affiliate_actions@impact": "2" },
    });
  });

  it("answers clicks and the conversion rate as no source yet, never 0", async () => {
    expect(sourcedKeyProblem("affiliate_clicks@impact")).toBe("affiliate_clicks has no source yet");
    expect(sourcedKeyProblem("affiliate_conversion_rate@impact")).toBe(
      "affiliate_conversion_rate has no source yet",
    );
    const result = await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId: brandA,
        from: "2026-03-02",
        to: "2026-03-06",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        metrics: ["affiliate_clicks", "affiliate_conversion_rate"],
      }),
    );
    expect(result.rows[0]?.values).toEqual({
      affiliate_clicks: null,
      affiliate_conversion_rate: null,
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "unbound_metric", metric: "affiliate_clicks" }),
      ]),
    );
  });

  it("shows a workspace only its own actions", async () => {
    expect(await totals({ metrics: ["affiliate_actions@impact"] })).toEqual({
      "affiliate_actions@impact": "4",
    });
    expect(
      (await query(B, brandB, { metrics: ["affiliate_actions@impact"] })).rows[0]?.values,
    ).toEqual({ "affiliate_actions@impact": "99" });
    const leaked = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(affiliateActionDaily).where(eq(affiliateActionDaily.connectionId, impactB)),
    );
    expect(leaked).toEqual([]);
  });
});
