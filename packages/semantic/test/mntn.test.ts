// MNTN (streaming TV) through the semantic layer, against a real database: its spend, impressions,
// First Touch conversions, view-through conversions and video depth answer; clicks and every rate
// built on them are refused and never offered, as MNTN stays out of `REPORTED_BY.clicks` until a
// real account shows its clicks (ADR 0051); and another workspace's rows stay out.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bareKeyReads,
  metricSources,
  querySourcedMetrics,
  QueryError,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const mntn = randomUUID();
const mntnB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const row = (workspaceId: string, connectionId: string, date: string, impressions: number) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "501",
  sourceTz: tz,
  currency: "USD",
  impressions,
  // Not offered to a CTV-only advertiser: unknown, never 0.
  clicks: null,
  spend: "100.25",
  conversions: "2",
  conversionsValue: "129",
  viewThroughConversions: 1,
  videoP25: String(impressions - 40),
  videoP50: String(impressions - 80),
  videoP75: String(impressions - 120),
  videoP100: String(impressions - 160),
  runId: run,
});

const CLICK_METRICS = ["clicks", "ctr", "cost_per_click", "ad_conversion_rate"];

describe("MNTN's metrics", () => {
  it("are offered for spend, impressions, conversions and video depth, never for clicks", () => {
    for (const key of [
      "spend",
      "impressions",
      "ad_conversions",
      "ad_conversion_value",
      "view_through_conversions",
      "video_p25",
      "video_completions",
    ]) {
      expect(metricSources(key), key).toContain("mntn");
    }
    for (const key of CLICK_METRICS) {
      expect(metricSources(key), key).not.toContain("mntn");
      expect(bareKeyReads(key, new Set(["mntn"])), key).toEqual([]);
    }
    expect(bareKeyReads("spend", new Set(["mntn"]))).toEqual(["mntn"]);
  });
});

describe.runIf(adminUrl)("MNTN's metrics, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const sourced = (q: Pick<MetricQuery, "metrics">, workspace = A) =>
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
    db = await migratedDatabase("backcast_semantic_mntn");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, conn] of [
      [A, brand, mntn],
      [B, brandB, mntnB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.execute(
          sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
        );
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: b,
          provider: "mntn",
          externalAccountId: conn,
          name: "MNTN advertiser",
        });
        await tx
          .insert(adCampaigns)
          .values({ workspaceId: ws, connectionId: conn, campaignId: "501", name: "Demo CTV" });
      });
    }
    await c.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(adCampaignDaily)
        .values([row(A, mntn, "2026-03-02", 20000), row(A, mntn, "2026-03-03", 10000)]),
    );
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(adCampaignDaily).values(row(B, mntnB, "2026-03-02", 99000)),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers spend, impressions, conversions and video depth from its campaign rows", async () => {
    const result = await sourced({
      metrics: [
        "spend@mntn",
        "impressions@mntn",
        "ad_conversions@mntn",
        "ad_conversion_value@mntn",
        "view_through_conversions@mntn",
        "video_completions@mntn",
      ],
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      {
        "spend@mntn": "200.5",
        "impressions@mntn": "30000",
        "ad_conversions@mntn": "4",
        "ad_conversion_value@mntn": "258",
        "view_through_conversions@mntn": "2",
        "video_completions@mntn": "29680",
      },
    ]);
  });

  it("refuses clicks and every rate built on them", async () => {
    for (const key of CLICK_METRICS) {
      await expect(sourced({ metrics: [`${key}@mntn`] }), key).rejects.toBeInstanceOf(QueryError);
    }
  });

  it("keeps another workspace's rows out", async () => {
    const fromB = await sourced({ metrics: ["impressions@mntn"] }, B);
    expect(fromB.rows[0]?.values).toEqual({ "impressions@mntn": "99000" });
  });
});
