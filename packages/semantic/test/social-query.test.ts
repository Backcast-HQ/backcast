// Organic social metrics (ADR 0022) through the semantic layer: a measure a platform leaves null is
// no data, the paired-rows rates count only rows reporting both parts, net followers per row, the
// follower count as each account's latest day added across accounts, views and watch time by
// traffic source and content type, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccountSnapshot,
  socialTrafficDaily,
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
const brandA = randomUUID();
const brandB = randomUUID();
const youtube = randomUUID();
// Another platform's account on the same tables: impressions and paid gains, no watch time.
const other = randomUUID();
const connB = randomUUID();
const run = randomUUID();
const CHANNEL = "UCexampleexampleexample1";

type Day = Partial<typeof socialAccountDaily.$inferInsert>;
const day = (
  workspaceId: string,
  connectionId: string,
  accountId: string,
  date: string,
  m: Day,
) => ({
  workspaceId,
  connectionId,
  accountId,
  date,
  sourceTz: "America/Los_Angeles",
  runId: run,
  ...m,
});
const snapshot = (
  workspaceId: string,
  connectionId: string,
  accountId: string,
  date: string,
  followers: number | null,
) => ({
  workspaceId,
  connectionId,
  accountId,
  date,
  sourceTz: "America/Los_Angeles",
  followers,
  posts: null,
  runId: run,
});

describe.runIf(adminUrl)("organic social metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (
    workspaceId: string,
    brandId: string,
    q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>,
  ) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        ...q,
      }),
    );
  const total = async (workspaceId: string, brandId: string, metric: string) =>
    (await query(workspaceId, brandId, { metrics: [metric] })).rows[0]?.values[metric];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_social");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [A, "alpha", brandA, [youtube, other]],
      [B, "bravo", brandB, [connB]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        for (const [i, conn] of conns.entries()) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id: conn,
            brandId: brand,
            // The other account is another platform's, which doesn't round its count.
            provider: conn === other ? "linkedin-pages" : "youtube",
            externalAccountId: `${slug}-${i}`,
            name: `${slug} ${i}`,
          });
        }
        for (const t of [
          "wh.social_account_daily",
          "wh.social_account_snapshot",
          "wh.social_traffic_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(socialAccountDaily).values([
        day(A, youtube, CHANNEL, "2026-03-02", {
          videoViews: 100,
          watchMinutes: "250",
          likes: 10,
          comments: 2,
          shares: 1,
          followersGained: 5,
          followersLost: 1,
        }),
        day(A, youtube, CHANNEL, "2026-03-03", {
          videoViews: 300,
          watchMinutes: "750",
          likes: 20,
          comments: 0,
          shares: 0,
          followersGained: 3,
          followersLost: 4,
        }),
        // Views with no watch time, impressions, gross and paid gains with no losses.
        day(A, other, "page-1", "2026-03-02", {
          impressions: 1000,
          clicks: 30,
          videoViews: 50,
          likes: 40,
          comments: 5,
          shares: 5,
          followersGained: 7,
          followersGainedPaid: 3,
        }),
        // A net change and paid gains, no gross gains.
        day(A, other, "page-1", "2026-03-03", {
          impressions: 2000,
          likes: 60,
          comments: 0,
          shares: 0,
          followersGainedPaid: 2,
          followersNetChange: 4,
        }),
      ]);
      // The channel's days by traffic source and content type, adding up to its days.
      const traffic = (
        date: string,
        trafficSource: string,
        contentType: string,
        videoViews: number,
        watchMinutes: string,
      ) => ({
        workspaceId: A,
        connectionId: youtube,
        accountId: CHANNEL,
        date,
        trafficSource,
        contentType,
        sourceTz: "America/Los_Angeles",
        videoViews,
        watchMinutes,
        runId: run,
      });
      await tx
        .insert(socialTrafficDaily)
        .values([
          traffic("2026-03-02", "yt_search", "video", 60, "200"),
          traffic("2026-03-02", "shorts", "short", 40, "50"),
          traffic("2026-03-03", "yt_search", "video", 220, "600"),
          traffic("2026-03-03", "related_video", "live", 80, "150"),
        ]);
      await tx.insert(socialAccountSnapshot).values([
        snapshot(A, youtube, CHANNEL, "2026-03-04", 1000),
        snapshot(A, youtube, CHANNEL, "2026-03-06", 1010),
        // Hidden: no data, never 0, and not the latest.
        snapshot(A, youtube, CHANNEL, "2026-03-07", null),
        snapshot(A, other, "page-1", "2026-03-05", 500),
        // A second channel on the same connection, read only on the 3rd.
        snapshot(A, youtube, "UCexampleexampleexample2", "2026-03-03", 20),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(socialAccountDaily).values(
        day(B, connB, CHANNEL, "2026-03-02", {
          videoViews: 99999,
          watchMinutes: "99999",
          likes: 99999,
          comments: 0,
          shares: 0,
          followersGained: 99999,
          followersLost: 0,
        }),
      );
      await tx
        .insert(socialAccountSnapshot)
        .values(snapshot(B, connB, CHANNEL, "2026-03-06", 99999));
      await tx.insert(socialTrafficDaily).values({
        workspaceId: B,
        connectionId: connB,
        accountId: CHANNEL,
        date: "2026-03-02",
        trafficSource: "yt_search",
        contentType: "video",
        sourceTz: "America/Los_Angeles",
        videoViews: 99999,
        watchMinutes: "99999",
        runId: run,
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums each measure over the rows that report it", async () => {
    expect(await total(A, brandA, "social_video_views")).toBe("450");
    expect(await total(A, brandA, "social_watch_minutes")).toBe("1000");
    expect(await total(A, brandA, "social_impressions")).toBe("3000");
    expect(await total(A, brandA, "social_clicks")).toBe("30");
    // Likes, comments and shares on every platform; clicks stay apart.
    expect(await total(A, brandA, "social_engagements")).toBe("143");
  });

  it("answers a measure no platform reports as no data, not 0", async () => {
    expect(await total(B, brandB, "social_impressions")).toBeNull();
    expect(await total(B, brandB, "social_engagement_rate")).toBeNull();
    expect(await total(B, brandB, "followers_gained_paid")).toBeNull();
  });

  it("counts only rows that report both parts of a paired-rows rate", async () => {
    // 1000 minutes over the 400 views that have watch time, not all 450: 150 seconds.
    expect(await total(A, brandA, "social_average_view_duration")).toBe("150");
    // 110 engagements beside impressions over 3000 impressions, not YouTube's 33 on top.
    expect(Number(await total(A, brandA, "social_engagement_rate"))).toBeCloseTo(3.6667, 4);
  });

  it("reads follower gains, losses and the net per row", async () => {
    // Gross gains, organic and paid: 5 + 3 + (7 + 3) + 2.
    expect(await total(A, brandA, "followers_gained")).toBe("20");
    expect(await total(A, brandA, "followers_gained_paid")).toBe("5");
    expect(await total(A, brandA, "followers_lost")).toBe("5");
    // (5 - 1) + (3 - 4) + (4 + 2); the row with gains but neither losses nor a net adds nothing.
    expect(await total(A, brandA, "net_followers")).toBe("9");
  });

  it("adds each account's latest follower count, whichever day each was read", async () => {
    // 1010 (the channel's last count) + 20 (the second channel's, on the same connection) + 500
    // (the page's), not only the latest day's 1010.
    expect(await total(A, brandA, "followers")).toBe("1530");
    // YouTube rounds its subscriber count; its daily gains and losses are exact.
    const read = await query(A, brandA, { metrics: ["followers", "followers_gained"] });
    expect(read.warnings).toEqual([
      { code: "rounded_count", metric: "followers", providers: ["youtube"] },
    ]);
    // By platform: each its own accounts, and only YouTube's is marked rounded.
    const split = await query(A, brandA, { metrics: ["followers"], groupBy: "platform" });
    expect(split.rows.map((r) => [r.dimensions?.platform, r.values.followers])).toEqual([
      ["linkedin-pages", "500"],
      ["youtube", "1030"],
    ]);
    expect(split.warnings).toEqual([
      { code: "rounded_count", metric: "followers", providers: ["youtube"] },
    ]);
    const byDay = await query(A, brandA, { metrics: ["followers"], granularity: "day" });
    expect(byDay.rows.map((r) => [r.from, r.values.followers])).toEqual([
      ["2026-03-02", null],
      ["2026-03-03", "20"],
      ["2026-03-04", "1000"],
      ["2026-03-05", "500"],
      ["2026-03-06", "1010"],
      ["2026-03-07", null],
      ["2026-03-08", null],
    ]);
  });

  it("splits YouTube's views and watch time by traffic source and content type, adding up", async () => {
    const by = async (dimension: "social.traffic_source" | "social.content_type") => {
      const r = await query(A, brandA, {
        metrics: ["social_video_views", "social_watch_minutes", "social_average_view_duration"],
        groupBy: dimension,
      });
      return {
        rows: r.rows.map((x) => [
          x.dimensions?.[dimension],
          x.values.social_video_views,
          x.values.social_watch_minutes,
        ]),
        warnings: r.warnings,
        duration: r.rows.map((x) => x.values.social_average_view_duration),
      };
    };
    const sources = await by("social.traffic_source");
    expect(sources.rows).toEqual([
      ["related_video", "80", "150"],
      ["shorts", "40", "50"],
      ["yt_search", "280", "800"],
    ]);
    // The re-cut adds up to YouTube's own totals: 400 views and 1000 minutes.
    expect(sources.rows.reduce((n, r) => n + Number(r[1]), 0)).toBe(400);
    expect(sources.rows.reduce((n, r) => n + Number(r[2]), 0)).toBe(1000);
    // Seconds per view, from the same rows.
    expect(sources.duration).toEqual(["112.5", "75", expect.stringMatching(/^171\.428/)]);
    // The other platform has no traffic sources: its 50 views are left out, and it's named.
    expect(
      sources.warnings.map((w) => (w.code === "not_by_dimension" ? w.platform : w.code)),
    ).toContain("linkedin-pages");
    const types = await by("social.content_type");
    expect(types.rows).toEqual([
      ["live", "80", "150"],
      ["short", "40", "50"],
      ["video", "280", "800"],
    ]);
    const shorts = await query(A, brandA, {
      metrics: ["social_video_views"],
      filter: { dimension: "social.content_type", values: ["short"] },
    });
    expect(shorts.rows[0]?.values.social_video_views).toBe("40");
    // Other social metrics have no such split.
    const likes = await query(A, brandA, {
      metrics: ["social_likes"],
      groupBy: "social.traffic_source",
    });
    expect(likes.rows.every((x) => x.values.social_likes === null)).toBe(true);
  });

  it("never reads another workspace's rows", async () => {
    expect(await total(B, brandB, "social_video_views")).toBe("99999");
    expect(await total(B, brandB, "followers")).toBe("99999");
    // By traffic source too: each workspace sees only its own.
    const split = async (ws: string, brand: string) =>
      (
        await query(ws, brand, {
          metrics: ["social_video_views"],
          groupBy: "social.traffic_source",
        })
      ).rows.map((r) => [r.dimensions?.["social.traffic_source"], r.values.social_video_views]);
    expect(await split(B, brandB)).toEqual([["yt_search", "99999"]]);
    expect(await split(A, brandA)).toEqual([
      ["related_video", "80"],
      ["shorts", "40"],
      ["yt_search", "280"],
    ]);
    // Brand A, asked from workspace B, isn't there at all.
    await expect(
      query(B, brandA, { metrics: ["social_video_views", "followers"] }),
    ).rejects.toThrow(/not found/);
  });
});
