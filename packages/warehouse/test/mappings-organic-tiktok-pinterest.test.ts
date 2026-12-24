// The organic TikTok and Pinterest mappings (ADR 0050): TikTok's views land in video_views,
// likes, comments and shares in their columns, gains and losses or a net change, never both, and
// bio link clicks as outbound clicks; posts land in wh.social_posts; the follower total fills
// past snapshot days with the day read's post count; reach lands as day rows by open_id. Pinterest's
// impressions, Pin clicks (as clicks), outbound clicks, saves and engagements (as the platform's
// own figure) land in theirs, everything it doesn't report null; its follower total lands as the
// day's snapshot, its post count null. Ids are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
  socialReach,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const OPEN_ID = "-000aDemoOpenIdForTests0000000001";
const PROFILE = "1000000000001";
const eqConnection = (id: string) => eq(socialAccountDaily.connectionId, id);
const eqSnapshotConnection = (id: string) => eq(socialAccountSnapshot.connectionId, id);
const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };

const tiktokDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-11-20",
  accountId: OPEN_ID,
  videoViews: 1350,
  likes: 60,
  comments: 6,
  shares: 4,
  followersGained: 22,
  followersLost: 9,
  followersNetChange: null,
  outboundClicks: 5,
  posts: [],
  ...over,
});
const tiktokPost = (over: Record<string, unknown> = {}) => ({
  id: "7400000000000000100",
  text: "Demo post 100 #demo",
  publishedAt: "2026-11-20T17:00:00.000Z",
  format: "video",
  durationSeconds: 15,
  permalink: "https://www.tiktok.com/@demo.roasters/video/7400000000000000100",
  ...over,
});
const pinterestDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-11-20",
  accountId: PROFILE,
  impressions: 2120,
  pinClicks: 105,
  outboundClicks: 28,
  saves: 52,
  engagements: 185,
  videoViews: null,
  ...over,
});

describe("organic TikTok and Pinterest mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands TikTok's views as video views, its bio link clicks as outbound clicks, and nothing it lacks", () => {
    const [row] = mappings.tiktokAccountDaily.map(
      mappings.tiktokAccountDay.parse(tiktokDay()),
      ctx,
    );
    expect(row).toMatchObject({
      accountId: OPEN_ID,
      sourceTz: "UTC",
      videoViews: 1350,
      likes: 60,
      comments: 6,
      shares: 4,
      followersGained: 22,
      followersLost: 9,
      followersNetChange: null,
      outboundClicks: 5,
      impressions: null,
      clicks: null,
      views: null,
      watchMinutes: null,
      saves: null,
      platformEngagements: null,
      followersGainedPaid: null,
    });
  });

  it("lands Pinterest's Pin clicks as clicks, its engagements as its own figure, and nothing it lacks", () => {
    const [row] = mappings.pinterestProfileDaily.map(
      mappings.pinterestProfileDay.parse(pinterestDay()),
      ctx,
    );
    expect(row).toMatchObject({
      accountId: PROFILE,
      impressions: 2120,
      clicks: 105,
      outboundClicks: 28,
      saves: 52,
      platformEngagements: 185,
      videoViews: null,
      likes: null,
      comments: null,
      shares: null,
      followersGained: null,
      followersLost: null,
      followersNetChange: null,
      views: null,
      watchMinutes: null,
    });
  });

  it("names TikTok's posts with the share_url it gives, kept only as an https address", () => {
    const names = (posts: Record<string, unknown>[]) =>
      mappings.tiktokAccountDaily.dimension
        ?.map(mappings.tiktokAccountDay.parse(tiktokDay({ posts })), ctx)
        .map((p) => (p as typeof socialPosts.$inferInsert).permalink);
    const { permalink: _, ...landedBefore } = tiktokPost();
    expect(
      names([
        tiktokPost(),
        tiktokPost({ permalink: null }),
        // A row landed before the connector read share_url: nothing, so the stored one is kept.
        landedBefore,
        tiktokPost({ permalink: "http://www.tiktok.com/@demo.roasters/video/1" }),
        tiktokPost({ permalink: `https://www.tiktok.com/${"x".repeat(2048)}` }),
      ]),
    ).toEqual([
      "https://www.tiktok.com/@demo.roasters/video/7400000000000000100",
      null,
      null,
      null,
      null,
    ]);
  });

  it("refuses rows that don't fit", () => {
    for (const bad of [
      tiktokDay({ videoViews: -1 }),
      tiktokDay({ followersNetChange: 3 }),
      tiktokDay({ accountId: "" }),
      tiktokDay({ posts: [tiktokPost({ id: "v1" })] }),
      tiktokDay({ posts: [tiktokPost({ format: "Video!" })] }),
    ]) {
      expect(mappings.tiktokAccountDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(
      mappings.tiktokAccountDay.safeParse(
        tiktokDay({ followersGained: null, followersLost: null, followersNetChange: -3 }),
      ).success,
    ).toBe(true);
    for (const bad of [pinterestDay({ outboundClicks: -1 }), pinterestDay({ accountId: "a1" })]) {
      expect(mappings.pinterestProfileDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("organic TikTok and Pinterest mappings, loaded", () => {
  const ws = randomUUID();
  const tiktok = randomUUID();
  const pinterest = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    provider: string,
    conn: string,
    stream: string,
    rows: object[],
    w: { from: string; to: string },
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: ["accountId"] }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor(provider, stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "UTC",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_organic_tiktok_pinterest");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values([
        {
          workspaceId: ws,
          id: tiktok,
          brandId: brand,
          provider: "tiktok",
          externalAccountId: OPEN_ID,
          name: "TikTok",
        },
        {
          workspaceId: ws,
          id: pinterest,
          brandId: brand,
          provider: "pinterest",
          externalAccountId: PROFILE,
          name: "Pinterest",
        },
      ]);
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads TikTok's days with their posts, and a general account's net change", async () => {
    const window = { from: "2026-11-20", to: "2026-11-21" };
    expect(
      await landAndLoad(
        "tiktok",
        tiktok,
        "account_daily",
        [
          tiktokDay({ posts: [tiktokPost()] }),
          tiktokDay({
            date: "2026-11-21",
            followersGained: null,
            followersLost: null,
            followersNetChange: -2,
            outboundClicks: null,
            posts: [
              tiktokPost({
                id: "7400000000000000101",
                format: "photo",
                text: null,
                permalink: null,
              }),
            ],
          }),
        ],
        window,
      ),
    ).toBe(2);
    const days = await select((tx) =>
      tx
        .select({
          date: socialAccountDaily.date,
          videoViews: socialAccountDaily.videoViews,
          net: socialAccountDaily.followersNetChange,
          gained: socialAccountDaily.followersGained,
          outbound: socialAccountDaily.outboundClicks,
        })
        .from(socialAccountDaily)
        .orderBy(asc(socialAccountDaily.date)),
    );
    expect(days).toEqual([
      { date: "2026-11-20", videoViews: 1350, net: null, gained: 22, outbound: 5 },
      { date: "2026-11-21", videoViews: 1350, net: -2, gained: null, outbound: null },
    ]);
    const posts = await select((tx) =>
      tx
        .select({
          id: socialPosts.postId,
          title: socialPosts.title,
          format: socialPosts.format,
          duration: socialPosts.durationSeconds,
          permalink: socialPosts.permalink,
        })
        .from(socialPosts)
        .orderBy(asc(socialPosts.postId)),
    );
    expect(posts).toEqual([
      {
        id: "7400000000000000100",
        title: "Demo post 100 #demo",
        format: "video",
        duration: 15,
        permalink: "https://www.tiktok.com/@demo.roasters/video/7400000000000000100",
      },
      { id: "7400000000000000101", title: null, format: "photo", duration: 15, permalink: null },
    ]);
  });

  it("fills TikTok's past snapshot days, and lands its reach as day rows", async () => {
    const window = { from: "2026-11-19", to: "2026-11-21" };
    const base = { accountId: OPEN_ID, name: "Demo Roasters", handle: "demo.roasters" };
    await landAndLoad(
      "tiktok",
      tiktok,
      "account_followers",
      [
        { ...base, date: "2026-11-19", followers: 10588, posts: null },
        { ...base, date: "2026-11-20", followers: 10600, posts: null },
        { ...base, date: "2026-11-21", followers: 10610, posts: 25 },
      ],
      window,
    );
    await landAndLoad(
      "tiktok",
      tiktok,
      "reach_day",
      [
        { date: "2026-11-19", accountId: OPEN_ID, reach: 640 },
        { date: "2026-11-20", accountId: OPEN_ID, reach: 650 },
      ],
      window,
    );
    const snapshots = await select((tx) =>
      tx
        .select({
          date: socialAccountSnapshot.date,
          followers: socialAccountSnapshot.followers,
          posts: socialAccountSnapshot.posts,
        })
        .from(socialAccountSnapshot)
        .orderBy(asc(socialAccountSnapshot.date)),
    );
    expect(snapshots).toEqual([
      { date: "2026-11-19", followers: 10588, posts: null },
      { date: "2026-11-20", followers: 10600, posts: null },
      { date: "2026-11-21", followers: 10610, posts: 25 },
    ]);
    const reach = await select((tx) =>
      tx
        .select({
          account: socialReach.accountId,
          period: socialReach.period,
          reach: socialReach.reach,
        })
        .from(socialReach)
        .orderBy(asc(socialReach.date)),
    );
    expect(reach).toEqual([
      { account: OPEN_ID, period: "day", reach: 640 },
      { account: OPEN_ID, period: "day", reach: 650 },
    ]);
    const names = await select((tx) => tx.select().from(socialAccounts));
    expect(names).toEqual([
      expect.objectContaining({
        accountId: OPEN_ID,
        name: "Demo Roasters",
        handle: "demo.roasters",
      }),
    ]);
  });

  it("loads Pinterest's organic days and its follower total", async () => {
    await landAndLoad(
      "pinterest",
      pinterest,
      "profile_daily",
      [pinterestDay(), pinterestDay({ date: "2026-11-21", videoViews: 310 })],
      { from: "2026-11-20", to: "2026-11-21" },
    );
    await landAndLoad(
      "pinterest",
      pinterest,
      "profile_followers",
      [
        {
          date: "2026-11-22",
          accountId: PROFILE,
          name: "Demo Roasters",
          handle: "demo.roasters",
          followers: 4200,
        },
      ],
      { from: "2026-11-22", to: "2026-11-22" },
    );
    const days = await select((tx) =>
      tx
        .select({
          date: socialAccountDaily.date,
          clicks: socialAccountDaily.clicks,
          outbound: socialAccountDaily.outboundClicks,
          saves: socialAccountDaily.saves,
          engagements: socialAccountDaily.platformEngagements,
          videoViews: socialAccountDaily.videoViews,
          likes: socialAccountDaily.likes,
        })
        .from(socialAccountDaily)
        .where(eqConnection(pinterest))
        .orderBy(asc(socialAccountDaily.date)),
    );
    expect(days).toEqual([
      {
        date: "2026-11-20",
        clicks: 105,
        outbound: 28,
        saves: 52,
        engagements: 185,
        videoViews: null,
        likes: null,
      },
      {
        date: "2026-11-21",
        clicks: 105,
        outbound: 28,
        saves: 52,
        engagements: 185,
        videoViews: 310,
        likes: null,
      },
    ]);
    const snapshot = await select((tx) =>
      tx
        .select({ followers: socialAccountSnapshot.followers, posts: socialAccountSnapshot.posts })
        .from(socialAccountSnapshot)
        .where(eqSnapshotConnection(pinterest)),
    );
    expect(snapshot).toEqual([{ followers: 4200, posts: null }]);
  });
});
