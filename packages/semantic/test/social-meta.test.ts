// Meta's organic metrics through the semantic layer (ADR 0046): views, saves and each platform's own
// engagements as their own inputs, social engagements only where likes, comments and shares are all
// reported (saves added), the views-based engagement rate as a ratio of sums, and social reach read
// from the one stored row of one account a result row is: never added across periods, days or
// accounts. Tenant isolation too. Account ids and numbers are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialReach,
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
const page = randomUUID();
const insta = randomUUID();
const pageB = randomUUID();
const run = randomUUID();
const TZ = "America/Los_Angeles";

const day = (
  workspaceId: string,
  connectionId: string,
  accountId: string,
  date: string,
  m: Partial<typeof socialAccountDaily.$inferInsert>,
) => ({ workspaceId, connectionId, accountId, date, sourceTz: TZ, runId: run, ...m });
const reach = (
  workspaceId: string,
  connectionId: string,
  accountId: string,
  period: "day" | "week" | "days_28" | "month",
  date: string,
  value: number,
) => ({
  workspaceId,
  connectionId,
  accountId,
  period,
  date,
  sourceTz: TZ,
  reach: value,
  runId: run,
});

describe.runIf(adminUrl)("Meta's organic social metrics", () => {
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
        now: new Date("2026-04-20T12:00:00Z"),
        ...q,
      }),
    );
  const one = async (metric: string, q: Partial<MetricQuery> = {}) =>
    (await query(A, brandA, { metrics: [metric], ...q })).rows[0]?.values[metric];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_social_meta");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [page, "facebook-pages"],
          [insta, "instagram"],
        ],
      ],
      [B, "bravo", brandB, [[pageB, "facebook-pages"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Los_Angeles",
          reportingCurrency: "USD",
        });
        for (const [id, provider] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: `${slug} ${provider}`,
          });
        }
        for (const t of ["wh.social_account_daily", "wh.social_reach"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(socialAccountDaily).values([
        // A Page: views, video views, reactions and Meta's own engagements; no comments or shares.
        day(A, page, "1001", "2026-03-02", {
          views: 1000,
          videoViews: 80,
          likes: 30,
          platformEngagements: 45,
        }),
        day(A, page, "1001", "2026-03-03", {
          views: 500,
          videoViews: 20,
          likes: 10,
          platformEngagements: 15,
        }),
        // Instagram: every part by day, saves too, and its own total interactions.
        day(A, insta, "17841400000000001", "2026-03-02", {
          views: 2000,
          likes: 100,
          comments: 10,
          shares: 5,
          saves: 5,
          platformEngagements: 125,
        }),
        day(A, insta, "17841400000000001", "2026-03-03", {
          views: 3000,
          likes: 50,
          comments: 0,
          shares: 0,
          saves: 30,
          platformEngagements: 80,
        }),
      ]);
      await tx.insert(socialReach).values([
        // The Page: each day, and the 7 and 28 days ending on each day.
        reach(A, page, "1001", "day", "2026-03-02", 700),
        reach(A, page, "1001", "day", "2026-03-03", 400),
        reach(A, page, "1001", "week", "2026-03-08", 2100),
        reach(A, page, "1001", "days_28", "2026-03-08", 5000),
        reach(A, page, "1001", "days_28", "2026-02-28", 4800),
        // Instagram: days, its Monday-to-Sunday weeks and its months.
        reach(A, insta, "17841400000000001", "day", "2026-03-02", 1500),
        reach(A, insta, "17841400000000001", "week", "2026-03-08", 3900),
        reach(A, insta, "17841400000000001", "month", "2026-02-28", 9000),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(socialAccountDaily)
        .values(day(B, pageB, "2002", "2026-03-02", { views: 99999, likes: 99999 }));
      await tx.insert(socialReach).values(reach(B, pageB, "2002", "week", "2026-03-08", 99999));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums views, saves and each platform's own engagements, from their own columns", async () => {
    expect(await one("social_views", { connectionIds: [page] })).toBe("1500");
    expect(await one("social_views", { connectionIds: [insta] })).toBe("5000");
    // Views aren't video views: the Page's video plays stay apart.
    expect(await one("social_video_views", { connectionIds: [page] })).toBe("100");
    expect(await one("social_saves", { connectionIds: [insta] })).toBe("35");
    expect(await one("social_saves", { connectionIds: [page] })).toBeNull();
    expect(await one("social_platform_engagements", { connectionIds: [page] })).toBe("60");
    expect(await one("social_platform_engagements", { connectionIds: [insta] })).toBe("205");
    // Neither reports impressions: no data, never views in their place.
    expect(await one("social_impressions")).toBeNull();
  });

  it("adds saves to social engagements, and has none for a Page without comments or shares", async () => {
    // 100 + 10 + 5 + 5, then 50 + 0 + 0 + 30.
    expect(await one("social_engagements", { connectionIds: [insta] })).toBe("200");
    expect(await one("social_engagements", { connectionIds: [page] })).toBeNull();
  });

  it("divides engagements by views as a ratio of sums, only where both are reported", async () => {
    // 200 engagements over 5000 views, not the days' mean of (6% + 2.67%) / 2.
    expect(await one("social_view_engagement_rate", { connectionIds: [insta] })).toBe("4");
    // The Page's views have no engagements beside them, so it has none, never 0.
    expect(await one("social_view_engagement_rate", { connectionIds: [page] })).toBeNull();
    // Both: only Instagram's rows count, the Page's views don't dilute it.
    expect(await one("social_view_engagement_rate")).toBe("4");
    // The impressions-based rate doesn't bind for either.
    expect(await one("social_engagement_rate")).toBeNull();
  });

  it("answers reach from the one stored row of one account a row is", async () => {
    const pageOnly = { connectionIds: [page] };
    // Each day.
    const byDay = await query(A, brandA, {
      metrics: ["social_reach"],
      granularity: "day",
      to: "2026-03-03",
      ...pageOnly,
    });
    expect(byDay.rows.map((r) => [r.from, r.values.social_reach])).toEqual([
      ["2026-03-02", "700"],
      ["2026-03-03", "400"],
    ]);
    expect(byDay.warnings).toEqual([]);
    // The 7 days ending on the 8th, a stored week, never the days' sum.
    expect(await one("social_reach", pageOnly)).toBe("2100");
    // The 28 days ending on the 8th.
    expect(await one("social_reach", { ...pageOnly, from: "2026-02-09", to: "2026-03-08" })).toBe(
      "5000",
    );
    // February 1 to 28: the Page's 28 days, Instagram's month.
    expect(await one("social_reach", { ...pageOnly, from: "2026-02-01", to: "2026-02-28" })).toBe(
      "4800",
    );
    expect(
      await one("social_reach", {
        connectionIds: [insta],
        from: "2026-02-01",
        to: "2026-02-28",
        granularity: "month",
      }),
    ).toBe("9000");
    // Instagram's Monday-to-Sunday week.
    expect(await one("social_reach", { connectionIds: [insta] })).toBe("3900");
  });

  it("refuses a range that is no stored period, and never adds two accounts' reach", async () => {
    const three = await query(A, brandA, {
      metrics: ["social_reach"],
      to: "2026-03-04",
      connectionIds: [page],
    });
    expect(three.rows[0]?.values.social_reach).toBeNull();
    expect(three.warnings).toEqual([
      {
        code: "not_by_period",
        metric: "social_reach",
        input: "social_reach",
        periods: ["day", "week", "days_28"],
      },
    ]);
    // The Page and the Instagram account together: two people counts, never summed.
    const both = await query(A, brandA, { metrics: ["social_reach"] });
    expect(both.rows[0]?.values.social_reach).toBeNull();
    expect(both.warnings.map((w) => w.code)).toEqual(["not_by_period"]);
    // Split by platform, each is its own account's row.
    const split = await query(A, brandA, { metrics: ["social_reach"], groupBy: "platform" });
    expect(split.rows.map((r) => [r.dimensions?.platform, r.values.social_reach])).toEqual([
      ["facebook-pages", "2100"],
      ["instagram", "3900"],
    ]);
    expect(split.warnings).toEqual([]);
  });

  it("never reads another workspace's rows", async () => {
    expect(
      (await query(B, brandB, { metrics: ["social_views", "social_reach"] })).rows[0]?.values,
    ).toEqual({ social_views: "99999", social_reach: "99999" });
    expect(await one("social_views")).toBe("6500");
    await expect(query(B, brandA, { metrics: ["social_reach"] })).rejects.toThrow(/not found/);
  });
});
