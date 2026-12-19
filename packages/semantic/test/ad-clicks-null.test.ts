// Ad clicks a platform doesn't report (ADR 0051), against a real database: null clicks are no
// data, never 0; a period with some reported days sums only those; the click rates read only the
// rows with clicks, a conversion action's included; the re-cuts follow the totals; a custom metric
// never reads the null as 0; and another workspace's rows stay out.
import { randomUUID } from "node:crypto";
import type { CustomMetricInput, MetricNode } from "@backcast/core";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adGroupDaily,
  adGroups,
  brands,
  connect,
  connections,
  createCustomMetric,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bareKeyReads,
  checkCustomMetric,
  metricSources,
  queryCustomMetrics,
  querySourcedMetrics,
  QueryError,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
// Two Google accounts, one reporting clicks and one not, and a Meta account that stops reporting.
const google = randomUUID();
const googleTv = randomUUID();
const meta = randomUUID();
const googleB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const row = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  date: string,
  impressions: number,
  clicks: number | null,
  spend: string,
  conversions: string | null = null,
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId,
  sourceTz: tz,
  currency: "USD",
  impressions,
  clicks,
  spend,
  conversions,
  runId: run,
});

const metric = (key: string): MetricNode => ({ kind: "metric", key });

describe.runIf(adminUrl)("ad clicks a platform doesn't report", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const sourced = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId: workspace === A ? brand : brandB,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ad_clicks_null");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(userA, (tx) =>
      tx.insert(users).values({ id: userA, email: "a@example.com" }),
    );
    for (const [ws, b, ids] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [googleTv, "google-ads"],
          [meta, "meta-ads"],
        ],
      ],
      [B, brandB, [[googleB, "google-ads"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of [
          "wh.ad_campaign_daily",
          "wh.ad_group_daily",
          "wh.ad_conversion_action_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        if (ws === A) {
          await tx.insert(memberships).values({ workspaceId: A, userId: userA, role: "admin" });
        }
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
            name: `${provider} account`,
          })),
        );
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Search" },
        { workspaceId: A, connectionId: googleTv, campaignId: "tv1", name: "TV" },
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
      ]);
      await tx.insert(adCampaignDaily).values([
        // Google: one account reports clicks on the 2nd only; the other never does.
        row(A, google, "g1", "2026-03-02", 100, 10, "10", "2"),
        row(A, googleTv, "tv1", "2026-03-02", 900, null, "90", "5"),
        row(A, googleTv, "tv1", "2026-03-03", 400, null, "40", "1"),
        // Meta: clicks on the 2nd, none reported on the 3rd.
        row(A, meta, "m1", "2026-03-02", 200, 20, "30"),
        row(A, meta, "m1", "2026-03-03", 300, null, "60"),
      ]);
      await tx.insert(adConversionActionDaily).values(
        [
          ["2026-03-02", "1"],
          ["2026-03-03", "4"],
        ].map(([date = "", conversions = ""]) => ({
          workspaceId: A,
          connectionId: meta,
          date,
          campaignId: "m1",
          actionId: "omni_purchase",
          actionCategory: "PURCHASE",
          sourceTz: tz,
          currency: "USD",
          conversions,
          conversionsValue: "0",
          runId: run,
        })),
      );
      await tx.insert(adGroups).values([
        { workspaceId: A, connectionId: google, adGroupId: "ag1", campaignId: "g1", name: "Shoes" },
        { workspaceId: A, connectionId: googleTv, adGroupId: "ag2", campaignId: "tv1", name: "TV" },
      ]);
      await tx.insert(adGroupDaily).values([
        { ...row(A, google, "g1", "2026-03-02", 100, 10, "10"), adGroupId: "ag1" },
        { ...row(A, googleTv, "tv1", "2026-03-02", 900, null, "90"), adGroupId: "ag2" },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(adCampaignDaily).values(row(B, googleB, "g1", "2026-03-03", 5000, 700, "70")),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers no data, never 0, for a period whose rows all lack clicks", async () => {
    const result = await sourced({
      metrics: ["clicks@google-ads", "ctr@google-ads", "cost_per_click@google-ads"],
      from: "2026-03-03",
      to: "2026-03-03",
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      {
        "clicks@google-ads": null,
        "ctr@google-ads": null,
        "cost_per_click@google-ads": null,
      },
    ]);
  });

  it("sums only the days and accounts that report clicks, the rates' other parts with them", async () => {
    const result = await sourced({
      metrics: [
        "clicks@google-ads",
        "impressions@google-ads",
        "ctr@google-ads",
        "cost_per_click@google-ads",
        "clicks@meta-ads",
        "ctr@meta-ads",
        "cost_per_click@meta-ads",
      ],
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      {
        "clicks@google-ads": "10",
        // Impressions on their own count every row.
        "impressions@google-ads": "1400",
        // 10 / 100, never 10 / 1400.
        "ctr@google-ads": "10",
        // 10 of spend over 10 clicks, never 140.
        "cost_per_click@google-ads": "1",
        "clicks@meta-ads": "20",
        "ctr@meta-ads": "10", // 20 / 200
        "cost_per_click@meta-ads": "1.5", // 30 / 20
      },
    ]);
  });

  it("counts conversions only on the days with clicks for the conversion rate, actions included", async () => {
    const result = await sourced({
      metrics: [
        "ad_conversions@google-ads",
        "ad_conversion_rate@google-ads",
        "ad_conversions@meta-ads",
        "ad_conversion_rate@meta-ads",
      ],
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      {
        "ad_conversions@google-ads": "8", // 2 + 5 + 1
        "ad_conversion_rate@google-ads": "20", // 2 / 10: the TV account's 6 have no clicks
        "ad_conversions@meta-ads": "5", // 1 + 4
        "ad_conversion_rate@meta-ads": "5", // 1 / 20: the 3rd's 4 purchases have no clicks
      },
    ]);
  });

  it("follows the totals on the re-cuts", async () => {
    const result = await sourced({
      metrics: ["clicks@google-ads", "ctr@google-ads"],
      from: "2026-03-02",
      to: "2026-03-02",
      groupBy: "ad.ad_group",
    });
    // The group that reports clicks answers; the TV account's group has no rows for them at all,
    // and its 900 impressions never join Shoes' in the rate.
    expect(result.rows.map((r) => [r.dimensions?.["ad.ad_group"] ?? null, r.values])).toEqual([
      ["Shoes", { "clicks@google-ads": "10", "ctr@google-ads": "10" }],
    ]);
  });

  it("never reads a custom metric's click part as 0", async () => {
    const input = (key: string, definition: MetricNode): CustomMetricInput => ({
      key,
      label: key,
      unit: "currency",
      direction: "down",
      definition,
    });
    await c.tenant.withWorkspace(A, (tx) =>
      createCustomMetric(
        tx,
        {
          workspaceId: A,
          brandId: brand,
          userId: userA,
          metric: input("tv_cpc", {
            kind: "calculated",
            op: "divide",
            left: metric("spend@google-ads"),
            right: metric("clicks@google-ads"),
          }),
        },
        checkCustomMetric,
      ),
    );
    const result = await c.tenant.withWorkspace(A, (tx) =>
      queryCustomMetrics(tx, {
        brandId: brand,
        metrics: ["metric.tv_cpc@google-ads"],
        from: "2026-03-03",
        to: "2026-03-03",
        granularity: "total",
        now,
      }),
    );
    expect(result.rows.map((r) => r.values)).toEqual([{ "metric.tv_cpc@google-ads": null }]);
  });

  it("keeps another workspace's rows out", async () => {
    const fromA = await sourced({
      metrics: ["clicks@google-ads"],
      from: "2026-03-03",
      to: "2026-03-03",
    });
    expect(fromA.rows[0]?.values).toEqual({ "clicks@google-ads": null });
    const fromB = await sourced(
      { metrics: ["clicks@google-ads", "ctr@google-ads"], from: "2026-03-03", to: "2026-03-03" },
      B,
    );
    expect(fromB.rows[0]?.values).toEqual({ "clicks@google-ads": "700", "ctr@google-ads": "14" });
  });

  it("offers clicks and the click rates only on the platforms that report clicks", async () => {
    const reporting = [
      "adroll",
      "amazon-ads",
      "choozle",
      "criteo",
      "google-ads",
      "linkedin-ads",
      "meta-ads",
      "microsoft-ads",
      "pinterest-ads",
      "reddit-ads",
      "snapchat-ads",
      "tiktok-ads",
    ];
    expect(metricSources("clicks")).toEqual(reporting);
    for (const rate of ["ctr", "cost_per_click"]) expect(metricSources(rate)).toEqual(reporting);
    for (const key of ["clicks", "ctr", "cost_per_click", "ad_conversion_rate"]) {
      expect(metricSources(key)).not.toContain("youtube");
      expect(bareKeyReads(key, new Set(["youtube"]))).toEqual([]);
      await expect(sourced({ metrics: [`${key}@youtube`] }), key).rejects.toBeInstanceOf(
        QueryError,
      );
    }
  });
});
