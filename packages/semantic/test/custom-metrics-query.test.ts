// Custom metrics (ADR 0044, Decision 9) against a real database: the checks on save (loops,
// missing and archived references, units, rates, numbers, sources), and answers built from any
// metric to any depth, a ratio of sums never an average of daily ratios, filtered per row, with
// blocked values, warnings said of the asked key, the flag, and tenant isolation.
import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type {
  BlendDefinition,
  CustomMetricInput,
  MetricNode,
  QueryRequest,
  SourceConditions,
} from "@backcast/core";
import {
  adCampaignDaily,
  adCampaigns,
  adReach,
  brands,
  connect,
  connections,
  BlendError,
  createBlend,
  createCustomMetric,
  CustomMetricError,
  deleteBlend,
  memberships,
  updateBlend,
  setCustomMetricArchived,
  updateCustomMetric,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brandCustomMetrics,
  builtMetricKey,
  metricKeySources,
  checkBlend,
  checkBlendDefinition,
  checkCustomMetric,
  queryBlendedMetrics,
  queryCustomMetrics,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const tiktok = randomUUID();
const googleB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const adRow = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  date: string,
  spend: string,
  clicks: number,
  currency = "USD",
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId,
  sourceTz: tz,
  currency,
  impressions: clicks * 10,
  clicks,
  spend,
  runId: run,
});

const metric = (key: string): MetricNode => ({ kind: "metric", key });
const num = (value: number): MetricNode => ({ kind: "number", value });
const calc = (
  op: "add" | "subtract" | "multiply" | "divide",
  left: MetricNode,
  right: MetricNode,
): MetricNode => ({ kind: "calculated", op, left, right });
const brandOnly = (source: string): SourceConditions => ({
  source,
  match: "all",
  when: [{ field: "campaign_name", op: "contains", value: "BRAND" }],
});
const filtered = (of: MetricNode, ...where: SourceConditions[]): MetricNode => ({
  kind: "filtered",
  of,
  where,
});
const input = (
  key: string,
  definition: MetricNode,
  unit: CustomMetricInput["unit"] = "currency",
): CustomMetricInput => ({
  key,
  label: key.replaceAll("_", " "),
  unit,
  direction: "up",
  definition,
});

/** The exact decimal a calculation gives, as the query writes it. */
const exact = (n: Decimal.Value, d: Decimal.Value) =>
  new (Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN }))(n).div(d).toFixed();

describe.runIf(adminUrl)("custom metrics, checked and queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  let brandSpend = "";
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const make = (m: CustomMetricInput, workspaceId = A, brandId = brand, userId = userA) =>
    c.tenant.withWorkspace(workspaceId, (tx) =>
      createCustomMetric(tx, { workspaceId, brandId, userId, metric: m }, checkCustomMetric),
    );
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof CustomMetricError ? e.message : Promise.reject(e)),
    );
  const query = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryCustomMetrics(tx, {
        brandId: workspace === A ? brand : brandB,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const request = (r: Partial<QueryRequest> & Pick<QueryRequest, "metrics">): QueryRequest => ({
    brand_id: brand,
    from: "2026-03-02",
    to: "2026-03-03",
    granularity: "total",
    ...r,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_custom_metrics");
    c = connect(db.appUrl, { max: 2 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await c.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, b, user, ids] of [
      [
        A,
        brand,
        userA,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [tiktok, "tiktok-ads"],
        ],
      ],
      [B, brandB, userB, [[googleB, "google-ads"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of ["wh.ad_campaign_daily", "wh.ad_reach"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-02-01', '2026-03-31')`,
          );
        }
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          ids.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: `${provider} ${id.slice(0, 4)}`,
            accountTimeZone: tz,
          })),
        );
      });
    }
    await inA(async (tx) => {
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Brand search" },
        { workspaceId: A, connectionId: google, campaignId: "g2", name: "Generic" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Brand awareness" },
        { workspaceId: A, connectionId: tiktok, campaignId: "t1", name: "Brand video" },
      ]);
      await tx.insert(adCampaignDaily).values([
        // Brand search: 2.00 a click the first day, 6.00 the second.
        adRow(A, google, "g1", "2026-03-02", "100", 50),
        adRow(A, google, "g1", "2026-03-03", "60", 10),
        adRow(A, google, "g2", "2026-03-02", "40", 20),
        adRow(A, google, "g2", "2026-03-03", "40", 40),
        adRow(A, meta, "m1", "2026-03-02", "30", 30),
        // A week before, for comparisons.
        adRow(A, google, "g1", "2026-02-28", "10", 5),
        // TikTok bills in euros, and there's no rate for them.
        adRow(A, tiktok, "t1", "2026-03-02", "7", 2, "EUR"),
      ]);
      // Meta's reach, stored per week and never added up (ADR 0035).
      await tx.insert(adReach).values({
        workspaceId: A,
        connectionId: meta,
        period: "week",
        date: "2026-03-02",
        campaignId: "m1",
        sourceTz: tz,
        reach: 700,
        impressions: 1400,
        runId: run,
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(adCampaigns)
        .values({ workspaceId: B, connectionId: googleB, campaignId: "g1", name: "Brand" });
      await tx.insert(adCampaignDaily).values(adRow(B, googleB, "g1", "2026-03-02", "9", 3));
    });
    brandSpend = await make(
      input("brand_spend", filtered(metric("spend@google-ads"), brandOnly("google-ads"))),
    );
    await make(
      input(
        "brand_clicks",
        filtered(metric("clicks@google-ads"), brandOnly("google-ads")),
        "count",
      ),
    );
    await make(
      input(
        "brand_cpc",
        calc(
          "divide",
          metric("metric.brand_spend@google-ads"),
          metric("metric.brand_clicks@google-ads"),
        ),
      ),
    );
    await make(
      input(
        "brand_share",
        calc(
          "multiply",
          calc("divide", metric("metric.brand_spend@google-ads"), metric("spend@google-ads")),
          num(100),
        ),
        "percent",
      ),
    );
    // Three levels down, through a rate.
    await make(
      input(
        "brand_share_again",
        calc("multiply", metric("metric.brand_share@google-ads"), num(1)),
        "percent",
      ),
    );
    // The same key in another workspace, built differently.
    await make(
      input("brand_spend", calc("multiply", metric("spend@google-ads"), num(2))),
      B,
      brandB,
      userB,
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  describe("on save", () => {
    const check = (
      key: string,
      definition: MetricNode,
      unit: CustomMetricInput["unit"] = "currency",
    ) => inA((tx) => checkCustomMetric(tx, { brandId: brand, key, unit, definition, id: null }));

    it("names the one source a metric reads, through the metrics it reads", async () => {
      expect(
        await check("x", calc("multiply", metric("metric.brand_cpc@google-ads"), num(2))),
      ).toEqual({
        sources: ["google-ads"],
      });
      expect(await check("y", calc("divide", metric("ctr@google-ads"), num(2)), "percent")).toEqual(
        {
          sources: ["google-ads"],
        },
      );
    });

    it("refuses a metric that reads itself, directly or through others, naming the loop", async () => {
      expect(
        await check(
          "brand_spend",
          calc("multiply", metric("metric.brand_spend@google-ads"), num(2)),
        ),
      ).toEqual({
        problem: "This would read itself: metric.brand_spend reads metric.brand_spend",
      });
      // Editing brand_spend to read brand_cpc, which reads brand_spend.
      expect(
        await refused(
          inA((tx) =>
            updateCustomMetric(
              tx,
              brandSpend,
              userA,
              {
                label: "brand spend",
                unit: "currency",
                direction: "up",
                definition: calc("multiply", metric("metric.brand_cpc@google-ads"), num(2)),
              },
              checkCustomMetric,
            ),
          ),
        ),
      ).toBe(
        "This would read itself: metric.brand_spend reads metric.brand_cpc reads metric.brand_spend",
      );
    });

    it("refuses what doesn't exist, is archived, or has no source in the brand", async () => {
      expect(await check("x", calc("multiply", metric("metric.nope@google-ads"), num(2)))).toEqual({
        problem: "metric.nope@google-ads isn't one of the brand's custom metrics",
      });
      // A custom metric is asked for with its own source.
      expect(
        await check("x", calc("multiply", metric("metric.brand_spend@meta-ads"), num(2))),
      ).toEqual({
        problem: "metric.brand_spend@meta-ads isn't one of the brand's custom metrics",
      });
      expect(await check("x", calc("multiply", metric("blend.nope"), num(2)))).toEqual({
        problem: "blend.nope isn't one of the brand's blends",
      });
      expect(await check("x", calc("multiply", metric("spend@nowhere"), num(2)))).toMatchObject({
        problem: expect.stringMatching(/spend has no source nowhere/),
      });
      expect(await check("x", calc("multiply", metric("spend@linkedin-ads"), num(2)))).toEqual({
        problem: "The brand has no linkedin-ads connection, so nothing would answer this",
      });
      const id = await make(input("old", calc("multiply", metric("spend@meta-ads"), num(2))));
      await inA((tx) => setCustomMetricArchived(tx, id, userA, true));
      expect(await check("x", calc("multiply", metric("metric.old@meta-ads"), num(2)))).toEqual({
        problem: "metric.old@meta-ads is archived: restore it to build on it",
      });
    });

    it("names every source a metric across sources reads, through the metrics it reads (ADR 0045)", async () => {
      expect(
        await check("x", calc("add", metric("spend@google-ads"), metric("spend@meta-ads"))),
      ).toEqual({ sources: ["google-ads", "meta-ads"] });
      expect(
        await check(
          "x",
          calc("add", metric("metric.brand_spend@google-ads"), metric("spend@meta-ads")),
        ),
      ).toEqual({ sources: ["google-ads", "meta-ads"] });
    });

    it("adds only what shares a unit, never a rate or a number, and keeps a sum's unit", async () => {
      expect(
        await check("x", calc("add", metric("spend@google-ads"), metric("clicks@google-ads"))),
      ).toEqual({
        problem:
          "What's added needs one unit: spend@google-ads is currency, clicks@google-ads is count",
      });
      expect(
        await check(
          "x",
          calc("add", metric("ctr@google-ads"), metric("ctr@google-ads")),
          "percent",
        ),
      ).toEqual({
        problem:
          "ctr@google-ads is a rate, and a rate is never added to anything: divide its parts instead",
      });
      expect(await check("x", calc("subtract", metric("spend@google-ads"), num(10)))).toMatchObject(
        {
          problem: expect.stringMatching(/^A number only multiplies or divides/),
        },
      );
      expect(
        await check(
          "x",
          calc("add", metric("metric.brand_cpc@google-ads"), metric("spend@google-ads")),
        ),
      ).toMatchObject({ problem: expect.stringMatching(/is a rate/) });
      expect(await check("x", calc("divide", metric("spend@google-ads"), num(0)))).toEqual({
        problem: "Can't divide by 0",
      });
      expect(await check("x", calc("multiply", num(2), num(3)))).toEqual({
        problem: "Calculate with at least one metric",
      });
      // A difference keeps its unit; a quotient's is the team's.
      expect(
        await check(
          "x",
          calc("subtract", metric("spend@google-ads"), metric("metric.brand_spend@google-ads")),
          "count",
        ),
      ).toEqual({
        problem: "This adds up currency, so its unit is currency",
      });
      expect(
        await check(
          "x",
          calc("divide", metric("spend@google-ads"), metric("clicks@google-ads")),
          "ratio",
        ),
      ).toEqual({
        sources: ["google-ads"],
      });
    });

    it("needs a filter's conditions for each source it reads, and none for another", async () => {
      expect(
        await check("x", filtered(metric("spend@google-ads"), brandOnly("meta-ads"))),
      ).toMatchObject({
        problem: expect.stringMatching(/^The conditions for meta-ads filter nothing/),
      });
      expect(
        await check(
          "x",
          filtered(metric("spend@google-ads"), brandOnly("google-ads"), brandOnly("meta-ads")),
        ),
      ).toMatchObject({ problem: expect.stringMatching(/^The conditions for meta-ads/) });
    });
  });

  describe("answered", () => {
    it("is a ratio of sums over the period, never an average of daily ratios", async () => {
      const result = await query({ metrics: ["metric.brand_cpc@google-ads"] });
      // 160 over 60 clicks, not the average of 2.00 and 6.00.
      expect(result.rows).toEqual([
        {
          from: "2026-03-02",
          to: "2026-03-03",
          values: { "metric.brand_cpc@google-ads": exact(160, 60) },
        },
      ]);
      const daily = await query({
        metrics: ["metric.brand_cpc@google-ads", "metric.brand_spend@google-ads"],
        granularity: "day",
      });
      expect(daily.rows.map((r) => r.values)).toEqual([
        { "metric.brand_cpc@google-ads": "2", "metric.brand_spend@google-ads": "100" },
        { "metric.brand_cpc@google-ads": "6", "metric.brand_spend@google-ads": "60" },
      ]);
      expect(result.customMetrics.map((m) => m.queryKey)).toEqual(["metric.brand_cpc@google-ads"]);
      expect(result.sources).toEqual([
        {
          key: "google-ads",
          connections: [{ id: google, name: `google-ads ${google.slice(0, 4)}` }],
        },
      ]);
    });

    it("answers to any depth, beside sourced keys, filtering each row as a field's rule does", async () => {
      const result = await query({
        metrics: [
          "metric.brand_share_again@google-ads",
          "metric.brand_share@google-ads",
          "spend@google-ads",
          "metric.brand_spend@google-ads",
        ],
      });
      expect(result.rows[0]?.values).toEqual({
        "metric.brand_share_again@google-ads": exact(16000, 240),
        "metric.brand_share@google-ads": exact(16000, 240),
        "spend@google-ads": "240",
        "metric.brand_spend@google-ads": "160",
      });
    });

    it("splits by a group, a filtered side 0 where its source reported but nothing matched", async () => {
      const result = await query({
        metrics: ["metric.brand_share@google-ads", "metric.brand_spend@google-ads"],
        groupBy: "campaign_name",
      });
      expect(result.rows.map((r) => [r.dimensions?.campaign_name, r.values])).toEqual([
        [
          "Brand search",
          { "metric.brand_share@google-ads": "100", "metric.brand_spend@google-ads": "160" },
        ],
        ["Generic", { "metric.brand_share@google-ads": "0", "metric.brand_spend@google-ads": "0" }],
      ]);
    });

    it("nulls what reads a value with no FX rate, and says so of the asked key", async () => {
      await make(
        input("brand_tiktok", filtered(metric("spend@tiktok-ads"), brandOnly("tiktok-ads"))),
      );
      await make(
        input("tiktok_doubled", calc("multiply", metric("metric.brand_tiktok@tiktok-ads"), num(2))),
      );
      const result = await query({ metrics: ["metric.tiktok_doubled@tiktok-ads"] });
      expect(result.rows[0]?.values).toEqual({ "metric.tiktok_doubled@tiktok-ads": null });
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "missing_fx_rate", currency: "EUR" }),
      );
    });

    it("filters a stored period's rows only at its own period, never adding periods up", async () => {
      await make(
        input("brand_reach", filtered(metric("reach@meta-ads"), brandOnly("meta-ads")), "count"),
      );
      // The whole ISO week it's stored for: the one campaign the filter keeps.
      const week = await query({ metrics: ["metric.brand_reach@meta-ads"], to: "2026-03-08" });
      expect(week.rows[0]?.values).toEqual({ "metric.brand_reach@meta-ads": "700" });
      // Two days of it are no stored period: null, said of the asked key.
      const days = await query({ metrics: ["metric.brand_reach@meta-ads"] });
      expect(days.rows[0]?.values).toEqual({ "metric.brand_reach@meta-ads": null });
      expect(days.warnings).toContainEqual(
        expect.objectContaining({
          code: "not_by_period",
          metric: "metric.brand_reach@meta-ads",
          input: "reach@meta-ads",
        }),
      );
    });

    it("nulls what can't split by the query's dimension, naming the asked key and what it read", async () => {
      const result = await query({ metrics: ["metric.brand_cpc@google-ads"], groupBy: "web.page" });
      expect(result.rows.every((r) => r.values["metric.brand_cpc@google-ads"] === null)).toBe(true);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: "not_by_dimension",
          metric: "metric.brand_cpc@google-ads",
          input: "spend@google-ads",
          dimension: "web.page",
        }),
      );
    });

    it("answers a blend beside a custom metric, with its parts", async () => {
      await inA((tx) =>
        createBlend(
          tx,
          {
            workspaceId: A,
            brandId: brand,
            userId: userA,
            blend: {
              key: "paid_spend",
              label: "Paid spend",
              direction: "neutral",
              definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
            },
          },
          checkBlend,
        ),
      );
      const result = await query({
        metrics: ["blend.paid_spend", "metric.brand_spend@google-ads"],
      });
      expect(result.rows[0]).toMatchObject({
        values: { "blend.paid_spend": "270", "metric.brand_spend@google-ads": "160" },
        parts: { "blend.paid_spend": { "spend@google-ads": "240", "spend@meta-ads": "30" } },
      });
      expect(result.blends.map((b) => b.metric)).toEqual(["blend.paid_spend"]);
    });

    it("still answers an archived metric, and refuses one the brand doesn't have", async () => {
      const id = await make(
        input("archived_spend", calc("multiply", metric("spend@meta-ads"), num(1))),
      );
      await inA((tx) => setCustomMetricArchived(tx, id, userA, true));
      expect(
        (await query({ metrics: ["metric.archived_spend@meta-ads"] })).rows[0]?.values,
      ).toEqual({
        "metric.archived_spend@meta-ads": "30",
      });
      await expect(query({ metrics: ["metric.nope@google-ads"] })).rejects.toThrow(
        "metric.nope@google-ads isn't one of the brand's custom metrics",
      );
      await expect(query({ metrics: ["metric.brand_spend@meta-ads"] })).rejects.toThrow(
        /isn't one of the brand's custom metrics/,
      );
    });

    it("lists the brand's custom metrics beside the catalog's", async () => {
      const listed = await inA((tx) => brandCustomMetrics(tx, brand));
      expect(listed).toContainEqual({
        key: "metric.brand_share@google-ads",
        label: "brand share",
        unit: "percent",
        direction: "up",
        source: "google-ads",
        archived: false,
      });
      expect(listed.map((m) => m.key)).not.toContain("metric.archived_spend@meta-ads");
    });
  });

  describe("through the query API", () => {
    const api = (r: QueryRequest) => inA((tx) => runQuery(tx, r, { now }));

    it("takes every key with its source", async () => {
      await expect(
        api(request({ metrics: ["metric.brand_cpc@google-ads", "spend"] })),
      ).rejects.toThrow(/Every metric names its one source/);
    });

    it("describes each custom metric in meta.metrics, and compares periods", async () => {
      const response = await api(
        request({
          metrics: ["metric.brand_cpc@google-ads", "spend@google-ads"],
          compare: "previous_period",
        }),
      );
      expect(response.rows[0]?.values).toEqual({
        "metric.brand_cpc@google-ads": exact(160, 60),
        "spend@google-ads": "240",
      });
      // The two days before: only 10 of brand spend over 5 clicks.
      expect(response.compare_rows?.[0]?.values).toEqual({
        "metric.brand_cpc@google-ads": "2",
        "spend@google-ads": "10",
      });
      expect(response.meta.metrics).toEqual([
        expect.objectContaining({
          key: "metric.brand_cpc@google-ads",
          label: "brand cpc",
          unit: "currency",
          direction: "up",
          source: "google-ads",
          archived_at: null,
          definition: calc(
            "divide",
            metric("metric.brand_spend@google-ads"),
            metric("metric.brand_clicks@google-ads"),
          ),
        }),
      ]);
      expect(response.meta.metrics?.[0]).not.toHaveProperty("created_by");
      expect(response.meta.blends).toBeUndefined();
    });

    it("answers a custom metric across sources as metric.<key>, with no parts, warning of overlap (ADR 0045)", async () => {
      await make(
        input("ads_spend", calc("add", metric("spend@google-ads"), metric("spend@meta-ads"))),
      );
      await make(
        input(
          "ads_conversions",
          calc("add", metric("ad_conversions@google-ads"), metric("ad_conversions@meta-ads")),
          "count",
        ),
      );
      const response = await api(
        request({ metrics: ["metric.ads_spend", "metric.ads_conversions", "spend@meta-ads"] }),
      );
      expect(response.rows[0]?.values).toMatchObject({
        "metric.ads_spend": "270",
        "spend@meta-ads": "30",
      });
      expect(response.rows[0]).not.toHaveProperty("parts");
      expect(response.meta.metrics?.[0]).toMatchObject({
        key: "metric.ads_spend",
        source: null,
        sources: ["google-ads", "meta-ads"],
      });
      expect(response.meta.warnings).toContainEqual({
        code: "attribution_overlap",
        metric: "metric.ads_conversions",
        providers: ["google-ads", "meta-ads"],
      });
      expect(response.meta.warnings).not.toContainEqual(
        expect.objectContaining({ code: "attribution_overlap", metric: "metric.ads_spend" }),
      );
    });
  });

  describe("calculated blends (step 3)", () => {
    const blend = (
      key: string,
      definition: MetricNode,
      unit?: "count" | "currency" | "percent" | "ratio" | "seconds",
    ) => ({
      key,
      label: key.replaceAll("_", " "),
      direction: "up" as const,
      ...(unit ? { unit } : {}),
      definition: { kind: "calculated" as const, definition },
    });
    const makeBlend = (b: ReturnType<typeof blend>) =>
      inA((tx) =>
        createBlend(
          tx,
          { workspaceId: A, brandId: brand, userId: userA, blend: b },
          checkBlendDefinition,
        ),
      );
    const blendRefused = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => (e instanceof BlendError ? e.message : Promise.reject(e)),
      );
    // Brand spend on Google Ads and on Meta, each its own filter.
    const brandAll = calc(
      "add",
      metric("metric.brand_spend@google-ads"),
      filtered(metric("spend@meta-ads"), brandOnly("meta-ads")),
    );
    let brandAllId = "";

    beforeAll(async () => {
      await inA((tx) =>
        createBlend(
          tx,
          {
            workspaceId: A,
            brandId: brand,
            userId: userA,
            blend: {
              key: "every_spend",
              label: "Every spend",
              direction: "neutral",
              definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
            },
          },
          checkBlend,
        ),
      );
      brandAllId = await makeBlend(blend("brand_all", brandAll));
    });

    it("answers a blend over custom metrics and filters, each part beside it", async () => {
      const result = await query({ metrics: ["blend.brand_all"] });
      expect(result.rows[0]).toMatchObject({
        values: { "blend.brand_all": "190" },
        parts: {
          "blend.brand_all": { "metric.brand_spend@google-ads": "160", "spend@meta-ads": "30" },
        },
      });
      // The blend query hands a calculated blend to the custom metric query.
      const blended = await inA((tx) =>
        queryBlendedMetrics(tx, {
          brandId: brand,
          metrics: ["blend.brand_all"],
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          now,
        }),
      );
      expect(blended.rows).toEqual(result.rows);
      expect(blended.blends.map((b) => b.metric)).toEqual(["blend.brand_all"]);
    });

    it("reads another blend and a rate as a ratio of sums, beside a custom metric", async () => {
      await makeBlend(
        blend(
          "brand_share_all",
          calc(
            "multiply",
            calc("divide", metric("blend.brand_all"), metric("blend.every_spend")),
            num(100),
          ),
          "percent",
        ),
      );
      const result = await query({
        metrics: ["blend.brand_share_all", "metric.brand_spend@google-ads"],
      });
      expect(result.rows[0]?.values).toEqual({
        "blend.brand_share_all": exact(19000, 270),
        "metric.brand_spend@google-ads": "160",
      });
      expect(result.rows[0]?.parts).toEqual({
        "blend.brand_share_all": { "blend.brand_all": "190", "blend.every_spend": "270" },
      });
      // Through the API, with only blend keys.
      const response = await inA((tx) =>
        runQuery(tx, request({ metrics: ["blend.brand_share_all"] }), { now }),
      );
      expect(response.rows[0]?.values).toEqual({ "blend.brand_share_all": exact(19000, 270) });
      expect(response.meta.blends?.[0]).toMatchObject({
        unit: "percent",
        definition: { kind: "calculated" },
      });
    });

    it("says a blend's unit: its parts', what it adds up, or the team's for a quotient", async () => {
      const unit = (definition: BlendDefinition, chosen?: "percent" | "count") =>
        inA((tx) =>
          checkBlendDefinition(definition, {
            template: false,
            tx,
            brandId: brand,
            key: "x",
            ...(chosen ? { unit: chosen } : {}),
          }),
        );
      const spendOver = (denominator: string) => ({
        kind: "ratio" as const,
        numerator: ["spend@google-ads"],
        denominator: [denominator],
        multiplier: 1,
      });
      expect(await unit({ kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] })).toEqual({
        unit: "currency",
      });
      expect(await unit({ kind: "sum", parts: ["clicks@google-ads", "clicks@meta-ads"] })).toEqual({
        unit: "count",
      });
      expect(await unit(spendOver("clicks@meta-ads"))).toEqual({ unit: "currency" });
      expect(await unit(spendOver("spend@meta-ads"))).toEqual({ unit: "ratio" });
      expect(await unit({ ...spendOver("spend@meta-ads"), multiplier: 100 })).toEqual({
        unit: "percent",
      });
      expect(
        await unit({ kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] }, "count"),
      ).toBe("This adds up currency, so its unit is currency");
      const quotient: BlendDefinition = {
        kind: "calculated",
        definition: calc("divide", metric("spend@google-ads"), metric("clicks@meta-ads")),
      };
      expect(await unit(quotient)).toMatch(/^Choose what its value is in/);
      expect(await unit(quotient, "percent")).toEqual({ unit: "percent" });
      expect(await unit({ kind: "calculated", definition: brandAll })).toEqual({
        unit: "currency",
      });
    });

    it("refuses one source, a loop through blends, and a metric read under two filters", async () => {
      const check = (key: string, definition: MetricNode) =>
        inA((tx) =>
          checkBlendDefinition(
            { kind: "calculated", definition },
            { template: false, tx, brandId: brand, key },
          ),
        );
      expect(await check("x", calc("multiply", metric("spend@google-ads"), num(2)))).toBe(
        "This reads only google-ads, so it's a custom metric of that source, not a blend",
      );
      expect(
        await check(
          "x",
          calc(
            "divide",
            filtered(metric("spend@google-ads"), brandOnly("google-ads")),
            calc("add", metric("spend@google-ads"), metric("spend@meta-ads")),
          ),
        ),
      ).toMatch(/^spend@google-ads is read under two different filters/);
      expect(
        await check("x", calc("add", metric("spend@google-ads"), metric("clicks@meta-ads"))),
      ).toMatch(/needs one unit/);
      // brand_all read by a new blend, then edited to read that blend: a loop.
      await makeBlend(
        blend("reads_brand_all", calc("multiply", metric("blend.brand_all"), num(2))),
      );
      expect(
        await blendRefused(
          inA((tx) =>
            updateBlend(
              tx,
              brandAllId,
              userA,
              {
                label: "brand all",
                direction: "up",
                definition: {
                  kind: "calculated",
                  definition: calc("multiply", metric("blend.reads_brand_all"), num(1)),
                },
              },
              checkBlendDefinition,
            ),
          ),
        ),
      ).toBe(
        "This would read itself: blend.brand_all reads blend.reads_brand_all reads blend.brand_all",
      );
    });

    it("says which key the builder would save: one source with it, several without (ADR 0045)", async () => {
      const key = (definition: MetricNode) =>
        inA((tx) => builtMetricKey(tx, brand, "draft", definition));
      expect(await key(calc("multiply", metric("spend@google-ads"), num(2)))).toEqual({
        key: "metric.draft@google-ads",
        sources: ["google-ads"],
        unit: "currency",
      });
      expect(await key(calc("add", metric("spend@google-ads"), metric("spend@meta-ads")))).toEqual({
        key: "metric.draft",
        sources: ["google-ads", "meta-ads"],
        unit: "currency",
      });
      expect(await key(calc("add", metric("spend@google-ads"), num(1)))).toMatchObject({
        problem: expect.stringMatching(/^A number only multiplies or divides/),
      });
    });

    it("keeps a blend that another blend reads, and a custom metric reads one", async () => {
      expect(await blendRefused(inA((tx) => deleteBlend(tx, brandAllId)))).toMatch(
        /^brand all can't be deleted: the blends “brand share all”, “reads brand all” read it/,
      );
      expect(
        await inA((tx) =>
          checkCustomMetric(tx, {
            brandId: brand,
            key: "x",
            unit: "currency",
            definition: calc("multiply", metric("blend.brand_all"), num(2)),
            id: null,
          }),
        ),
      ).toEqual({ sources: ["google-ads", "meta-ads"] });
    });
  });

  describe("tenant isolation", () => {
    it("answers each workspace's own definition, and never another's brand", async () => {
      expect(
        (await query({ metrics: ["metric.brand_spend@google-ads"] }, B)).rows[0]?.values,
      ).toEqual({
        "metric.brand_spend@google-ads": "18",
      });
      // A's brand, asked from B: RLS hides it, so it's not found.
      await expect(
        c.tenant.withWorkspace(B, (tx) =>
          queryCustomMetrics(tx, {
            brandId: brand,
            metrics: ["metric.brand_cpc@google-ads"],
            from: "2026-03-02",
            to: "2026-03-03",
            granularity: "total",
            now,
          }),
        ),
      ).rejects.toMatchObject({ reason: "not_found" });
      // B can't build on A's metrics, nor list them.
      expect(
        await c.tenant.withWorkspace(B, (tx) =>
          checkCustomMetric(tx, {
            brandId: brandB,
            key: "x",
            unit: "currency",
            definition: calc("multiply", metric("metric.brand_cpc@google-ads"), num(2)),
            id: null,
          }),
        ),
      ).toEqual({ problem: "metric.brand_cpc@google-ads isn't one of the brand's custom metrics" });
      expect(await c.tenant.withWorkspace(B, (tx) => brandCustomMetrics(tx, brand))).toEqual([]);
      // Nor read the sources of A's metrics, which the builder offers.
      expect(
        await c.tenant.withWorkspace(B, (tx) =>
          metricKeySources(tx, brand, ["metric.brand_cpc@google-ads", "blend.brand_all"]),
        ),
      ).toEqual(
        new Map([
          ["metric.brand_cpc@google-ads", []],
          ["blend.brand_all", []],
        ]),
      );
      expect(
        await inA((tx) =>
          metricKeySources(tx, brand, ["metric.brand_cpc@google-ads", "blend.brand_all"]),
        ),
      ).toEqual(
        new Map([
          ["metric.brand_cpc@google-ads", ["google-ads"]],
          ["blend.brand_all", ["google-ads", "meta-ads"]],
        ]),
      );
      // A blend with a custom metric part: another workspace's brand is not found, and its own
      // brand has no such blend.
      await expect(
        c.tenant.withWorkspace(B, (tx) =>
          queryBlendedMetrics(tx, {
            brandId: brand,
            metrics: ["blend.brand_all"],
            from: "2026-03-02",
            to: "2026-03-03",
            granularity: "total",
            now,
          }),
        ),
      ).rejects.toMatchObject({ reason: "not_found" });
      await expect(query({ metrics: ["blend.brand_all"] }, B)).rejects.toThrow(
        "blend.brand_all isn't one of the brand's blends",
      );
    });
  });
});
