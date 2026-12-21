// Organic posts through the semantic layer (ADR 0052): post metrics read each post's snapshot at
// one age by the day it was published in the brand's zone; a post without that age's snapshot has
// no value; per post is a ratio of sums over the posts measured; posts published count by publish
// day in the brand's zone; the post dimensions split post metrics only, never account metrics; a
// field reads a post's caption and format, and a lookup on post.id, consulted first, names posts by
// hand. Tenant isolation too. Ids, captions and numbers are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  createField,
  createLookup,
  socialAccountDaily,
  socialPosts,
  socialPostSnapshot,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { metricSources, queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const page = randomUUID();
const insta = randomUUID();
const tube = randomUUID();
const linked = randomUUID();
const pageB = randomUUID();
const run = randomUUID();
const TZ = "America/Los_Angeles";

const post = (
  workspaceId: string,
  connectionId: string,
  postId: string,
  publishedAt: string,
  format: string,
  title: string | null,
) => ({ workspaceId, connectionId, postId, accountId: "1001", publishedAt, format, title });
const snap = (
  workspaceId: string,
  connectionId: string,
  postId: string,
  publishedDate: string,
  ageDays: number,
  m: Partial<typeof socialPostSnapshot.$inferInsert>,
) => {
  const date = new Date(Date.parse(`${publishedDate}T00:00:00Z`) + ageDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return {
    workspaceId,
    connectionId,
    accountId: "1001",
    postId,
    date,
    publishedDate,
    ageDays,
    sourceTz: TZ,
    runId: run,
    ...m,
  };
};

describe.runIf(adminUrl)("organic post metrics", () => {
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
        from: "2026-03-01",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-04-20T12:00:00Z"),
        ...q,
      }),
    );
  const onPage = (metrics: string[], q: Partial<MetricQuery> = {}) =>
    query(A, brandA, { metrics, connectionIds: [page], ...q });
  const values = async (metrics: string[], q: Partial<MetricQuery> = {}) =>
    (await onPage(metrics, q)).rows[0]?.values;
  const grouped = async (metric: string, groupBy: string, q: Partial<MetricQuery> = {}) =>
    Object.fromEntries(
      (await onPage([metric], { groupBy, ...q })).rows.map((r) => [
        r.dimensions?.[groupBy] ?? "(none)",
        r.values[metric],
      ]),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_post_metrics");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [page, "facebook-pages"],
          [insta, "instagram"],
          [tube, "youtube"],
          [linked, "linkedin-pages"],
        ],
      ],
      [B, "bravo", brandB, [[pageB, "facebook-pages"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        // The brand reports in Chicago, two hours ahead of the platforms' Pacific days.
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Chicago",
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
        for (const t of ["wh.social_account_daily", "wh.social_post_snapshot"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-04-30')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(socialPosts).values([
        // Monday 09:00 in Chicago.
        post(A, page, "p1", "2026-03-02T15:00:00Z", "image", "New #recipe: pancakes"),
        // Monday 21:30 in Chicago (Tuesday in UTC, Monday in Pacific).
        post(A, page, "p2", "2026-03-03T03:30:00Z", "reel", "Behind the scenes"),
        // Thursday: read at 1 day, but not yet at 7.
        post(A, page, "p3", "2026-03-05T18:00:00Z", "image", "Soup #recipe"),
        post(A, insta, "m1", "2026-03-02T18:00:00Z", "carousel", "New colors"),
        post(A, tube, "v1", "2026-03-04T16:00:00Z", "video", "How we make it"),
        post(A, linked, "urn:li:share:1", "2026-03-03T16:00:00Z", "document", "Field guide"),
      ]);
      await tx.insert(socialPostSnapshot).values([
        snap(A, page, "p1", "2026-03-02", 1, {
          views: 100,
          reach: 80,
          likes: 10,
          comments: 2,
          shares: 1,
        }),
        snap(A, page, "p1", "2026-03-02", 7, {
          views: 400,
          reach: 300,
          likes: 40,
          comments: 5,
          shares: 3,
        }),
        snap(A, page, "p2", "2026-03-02", 7, {
          views: 1000,
          reach: 900,
          likes: 50,
          comments: 10,
          shares: 20,
        }),
        snap(A, page, "p3", "2026-03-05", 1, {
          views: 60,
          reach: 50,
          likes: 6,
          comments: 0,
          shares: 0,
        }),
        snap(A, insta, "m1", "2026-03-02", 7, {
          views: 2000,
          reach: 1500,
          likes: 100,
          comments: 10,
          shares: 5,
          saves: 5,
        }),
        // YouTube's views are its video views; it reports no reach.
        snap(A, tube, "v1", "2026-03-04", 7, {
          videoViews: 300,
          likes: 30,
          comments: 3,
          shares: 2,
        }),
        // LinkedIn's impressions aren't views; its unique impressions are the members reached.
        snap(A, linked, "urn:li:share:1", "2026-03-03", 7, {
          impressions: 900,
          reach: 600,
          clicks: 70,
          likes: 20,
          comments: 4,
          shares: 1,
        }),
      ]);
      await tx.insert(socialAccountDaily).values({
        workspaceId: A,
        connectionId: page,
        accountId: "1001",
        date: "2026-03-02",
        sourceTz: TZ,
        views: 5000,
        likes: 200,
        runId: run,
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(socialPosts)
        .values(post(B, pageB, "b1", "2026-03-02T15:00:00Z", "image", "Other brand"));
      await tx
        .insert(socialPostSnapshot)
        .values(snap(B, pageB, "b1", "2026-03-02", 7, { views: 99999, likes: 1 }));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads each post at the age asked for, by the day it was published", async () => {
    expect(
      await values([
        "post_views_7d",
        "post_reach_7d",
        "post_engagements_7d",
        "posts_measured_7d",
        "post_views_1d",
        "posts_measured_1d",
      ]),
    ).toEqual({
      post_views_7d: "1400",
      post_reach_7d: "1200",
      // (40 + 5 + 3) + (50 + 10 + 20)
      post_engagements_7d: "128",
      // p3 is too young for 7 days: no value, not 0.
      posts_measured_7d: "2",
      post_views_1d: "160",
      posts_measured_1d: "2",
    });
  });

  it("gives per-post numbers and the engagement rate as ratios of sums", async () => {
    const v = await values([
      "post_views_per_post_7d",
      "post_engagements_per_post_7d",
      "post_engagement_rate_7d",
    ]);
    expect(v).toEqual({
      post_views_per_post_7d: "700",
      post_engagements_per_post_7d: "64",
      post_engagement_rate_7d: "9.142857142857142857142857142857143",
    });
  });

  it("counts posts published by their publish day in the brand's zone", async () => {
    const byDay = await onPage(["social_posts_published"], { granularity: "day" });
    expect(
      byDay.rows
        .filter((r) => r.values.social_posts_published !== null)
        .map((r) => [r.from, r.values.social_posts_published]),
    ).toEqual([
      ["2026-03-02", "2"],
      ["2026-03-05", "1"],
    ]);
    expect(
      (await query(A, brandA, { metrics: ["social_posts_published"] })).rows[0]?.values,
    ).toEqual({ social_posts_published: "6" });
  });

  it("splits post metrics by the post's format, hour and weekday in the brand's zone", async () => {
    expect(await grouped("post_views_7d", "post.format")).toEqual({ image: "400", reel: "1000" });
    expect(await grouped("post_views_7d", "post.hour")).toEqual({ "09": "400", "21": "1000" });
    expect(await grouped("social_posts_published", "post.weekday")).toEqual({
      Monday: "2",
      Thursday: "1",
    });
    expect(await grouped("post_views_7d", "post.id")).toEqual({ p1: "400", p2: "1000" });
    expect(await grouped("post_views_1d", "post.caption")).toEqual({
      "New #recipe: pancakes": "100",
      "Soup #recipe": "60",
    });
  });

  it("never splits an account's own metrics by a post's", async () => {
    const result = await onPage(["social_views"], { groupBy: "post.format" });
    expect(result.rows.every((r) => r.values.social_views === null)).toBe(true);
    expect(result.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "social_views",
      input: "social_views",
      dimension: "post.format",
    });
  });

  it("reads YouTube's video views as its posts' views, and has no reach for it", async () => {
    const v = (await query(A, brandA, { metrics: ["post_views_7d"], connectionIds: [tube] }))
      .rows[0]?.values;
    expect(v).toEqual({ post_views_7d: "300" });
    expect(metricSources("post_views_7d")).toEqual(["facebook-pages", "instagram", "youtube"]);
    expect(metricSources("post_reach_7d")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
    ]);
    // TikTok's posts land in wh.social_posts too (ADR 0050), with no snapshots yet.
    expect(metricSources("social_posts_published")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
      "tiktok",
      "youtube",
    ]);
  });

  it("reads LinkedIn's posts: reactions, comments and reposts, and its members reached, no views", async () => {
    const v = (
      await query(A, brandA, {
        metrics: [
          "post_engagements_7d",
          "post_reach_7d",
          "posts_measured_7d",
          "post_views_7d",
          "post_engagement_rate_7d",
          "social_posts_published",
        ],
        connectionIds: [linked],
      })
    ).rows[0]?.values;
    expect(v).toEqual({
      post_engagements_7d: "25",
      post_reach_7d: "600",
      posts_measured_7d: "1",
      post_views_7d: null,
      post_engagement_rate_7d: null,
      social_posts_published: "1",
    });
    expect(metricSources("post_engagements_7d")).toEqual([
      "facebook-pages",
      "instagram",
      "linkedin-pages",
      "youtube",
    ]);
    // Engagements over views: LinkedIn has no post views, so it's no source of the rate.
    expect(metricSources("post_engagement_rate_7d")).toEqual([
      "facebook-pages",
      "instagram",
      "youtube",
    ]);
  });

  it("groups posts by a field over their caption and format", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      createField(tx, A, brandA, {
        key: "content_type",
        label: "Content type",
        rules: [
          {
            when: [{ field: "post.caption", op: "contains", value: "#recipe" }],
            then: { value: "Recipe" },
          },
          { when: [{ field: "post.format", op: "is", value: "reel" }], then: { value: "Reel" } },
        ],
        fallback: { value: "Other" },
      }),
    );
    expect(await grouped("post_views_7d", "content_type")).toEqual({
      Recipe: "400",
      Reel: "1000",
    });
    expect(await grouped("social_posts_published", "content_type")).toEqual({
      Recipe: "2",
      Reel: "1",
    });
  });

  it("names a post by hand through a lookup on post.id, consulted before the field's rules", async () => {
    await c.tenant.withWorkspace(A, async (tx) => {
      await createLookup(
        tx,
        A,
        brandA,
        {
          key: "pillar_facebook_pages",
          label: "Content pillar (set by hand)",
          source: "facebook-pages",
          dimension: "post.id",
          fallback: { kind: "none" },
        },
        [{ key: "p1", value: "Tutorial" }],
        null,
      );
      await createField(tx, A, brandA, {
        key: "pillar",
        label: "Content pillar",
        rules: [
          {
            when: [{ field: "pillar_facebook_pages", op: "is_set" }],
            then: { field: "pillar_facebook_pages" },
          },
          {
            when: [{ field: "post.caption", op: "contains", value: "#recipe" }],
            then: { value: "Recipe" },
          },
        ],
        fallback: { value: "Other" },
      });
    });
    // p1's caption says recipe, but the hand-set name wins.
    expect(await grouped("post_views_7d", "pillar")).toEqual({ Tutorial: "400", Other: "1000" });
  });

  it("keeps each workspace to its own posts", async () => {
    const own = await query(B, brandB, { metrics: ["post_views_7d", "social_posts_published"] });
    expect(own.rows[0]?.values).toEqual({ post_views_7d: "99999", social_posts_published: "1" });
    // Another workspace's connection named in the query reads nothing.
    const other = await query(B, brandB, { metrics: ["post_views_7d"], connectionIds: [page] });
    expect(other.rows[0]?.values.post_views_7d ?? null).toBeNull();
    const fromA = await query(A, brandA, { metrics: ["post_views_7d"], connectionIds: [pageB] });
    expect(fromA.rows[0]?.values.post_views_7d ?? null).toBeNull();
  });
});
