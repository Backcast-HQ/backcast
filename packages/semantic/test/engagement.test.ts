// Paid ad engagement (ADR 0023) through queryMetrics: counts summed over the sources that report
// them, no data where none does, rates on paired rows only, and each workspace's rows its own.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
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
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const meta = randomUUID();
const linkedin = randomUUID();
const otherLinkedin = randomUUID();
const run = randomUUID();

type Counts = Partial<
  Record<"videoViews" | "likes" | "comments" | "shares" | "follows" | "engagements", number>
>;
const fact = (
  workspaceId: string,
  connectionId: string,
  date: string,
  spend: string,
  impressions: number,
  counts: Counts = {},
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: "c1",
  sourceTz: "UTC",
  currency: "USD",
  impressions,
  clicks: 1,
  spend,
  runId: run,
  ...counts,
});

describe.runIf(adminUrl)("paid ad engagement, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const total = async (metrics: string[], q: Partial<MetricQuery> = {}) =>
    (
      await inA((tx) =>
        queryMetrics(tx, {
          brandId: brand,
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          metrics,
          ...q,
        }),
      )
    ).rows[0]?.values;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_engagement");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, ids] of [
      [A, brand, [meta, linkedin]],
      [B, otherBrand, [otherLinkedin]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          ids.map((id) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider: id === meta ? "meta-ads" : "linkedin-ads",
            externalAccountId: id,
            name: id === meta ? "Meta" : "LinkedIn",
            accountTimeZone: "UTC",
          })),
        );
        await tx.execute(
          sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
        );
      });
    }
    await inA((tx) =>
      tx.insert(adCampaignDaily).values([
        // Meta reports none of the counts: its spend and impressions stay out of the rates.
        fact(A, meta, "2026-03-02", "300", 30000),
        fact(A, meta, "2026-03-03", "300", 30000),
        fact(A, linkedin, "2026-03-02", "100", 1000, {
          videoViews: 400,
          likes: 3,
          comments: 1,
          shares: 0,
          follows: 2,
          engagements: 40,
        }),
        fact(A, linkedin, "2026-03-03", "60", 2000, {
          videoViews: 200,
          likes: 5,
          comments: 0,
          shares: 1,
          follows: 0,
          engagements: 20,
        }),
      ]),
    );
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(adCampaignDaily).values(
        fact(B, otherLinkedin, "2026-03-02", "9999", 99999, {
          videoViews: 99999,
          likes: 999,
          engagements: 9999,
        }),
      ),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums each count over the sources that report it", async () => {
    expect(
      await total(["video_views", "likes", "comments", "shares", "follows", "paid_engagements"]),
    ).toEqual({
      video_views: "600",
      likes: "8",
      comments: "1",
      shares: "1",
      follows: "2",
      paid_engagements: "60",
    });
  });

  it("works its rates out on paired rows only, never with Meta's spend", async () => {
    expect(
      await total(["cost_per_video_view", "cost_per_paid_engagement", "paid_engagement_rate"]),
    ).toEqual({
      cost_per_video_view: "0.2666666666666666666666666666666667", // 160 / 600
      cost_per_paid_engagement: "2.666666666666666666666666666666667", // 160 / 60
      paid_engagement_rate: "2", // 60 / 3000 * 100
    });
    // Every row still counts toward spend itself.
    expect(await total(["spend", "impressions"])).toEqual({ spend: "760", impressions: "63000" });
  });

  it("is no data, not zero, where no source reports the count", async () => {
    // A brand with only Meta: no row carries a count, so there's nothing to add up or divide.
    await inA((tx) =>
      tx
        .update(connections)
        .set({ inReports: false })
        .where(sql`${connections.id} = ${linkedin}`),
    );
    try {
      expect(await total(["video_views", "cost_per_video_view", "spend"])).toEqual({
        video_views: null,
        cost_per_video_view: null,
        spend: "600",
      });
    } finally {
      await inA((tx) =>
        tx
          .update(connections)
          .set({ inReports: true })
          .where(sql`${connections.id} = ${linkedin}`),
      );
    }
  });

  it("keeps each workspace's counts to itself", async () => {
    // B's brand named from A reads nothing; B reads only its own.
    const fromA = await inA((tx) =>
      queryMetrics(tx, {
        brandId: otherBrand,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        metrics: ["video_views"],
      }),
    ).catch((e: Error) => e.message);
    expect(fromA).toMatch(/not found/);
    const fromB = await c.tenant.withWorkspace(B, (tx) =>
      queryMetrics(tx, {
        brandId: otherBrand,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        metrics: ["video_views", "likes"],
      }),
    );
    expect(fromB.rows[0]?.values).toEqual({ video_views: "99999", likes: "999" });
  });
});
