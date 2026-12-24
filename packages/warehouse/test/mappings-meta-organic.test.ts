// The Facebook Page and Instagram mappings (ADR 0046): views land as views, never impressions or
// video views; what Meta doesn't report by day stays null; a Page's follower total fills past
// snapshot days; posts land in wh.social_posts with their format, stories never; and each reach
// stream lands its own period in wh.social_reach without clearing another's. Ids are made up.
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

const PAGE = "100000000000001";
const IG = "17841400000000001";
const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/Los_Angeles",
};

const pageDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-01",
  accountId: PAGE,
  views: 1200,
  videoViews: 90,
  reactions: 40,
  postEngagements: 75,
  followersGained: 6,
  followersLost: 2,
  followersNetChange: null,
  posts: [],
  ...over,
});
const igDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-01",
  accountId: IG,
  views: 3000,
  likes: 120,
  comments: 9,
  shares: 4,
  saves: 11,
  totalInteractions: 150,
  followersGained: 8,
  followersLost: 1,
  media: [],
  ...over,
});
const post = (over: Record<string, unknown> = {}) => ({
  id: `${PAGE}_200000000000001`,
  text: "Spring drop is live",
  publishedAt: "2026-03-01T17:00:00Z",
  format: "image",
  ...over,
});

/** The connectors' stream keys, as the raw landing uses them. */
const KEY = ["accountId"];

describe("Facebook Page and Instagram mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands a Page's views, reactions and its own engagements, and null for what Meta doesn't report", () => {
    const [row] = mappings.facebookPageDaily.map(mappings.facebookPageDay.parse(pageDay()), ctx);
    expect(row).toMatchObject({
      accountId: PAGE,
      views: 1200,
      videoViews: 90,
      likes: 40,
      platformEngagements: 75,
      followersGained: 6,
      followersLost: 2,
      followersNetChange: null,
      impressions: null,
      comments: null,
      shares: null,
      clicks: null,
      saves: null,
      watchMinutes: null,
    });
  });

  it("keeps a Page's net change only without gains and losses", () => {
    const net = pageDay({ followersGained: null, followersLost: null, followersNetChange: -3 });
    const [row] = mappings.facebookPageDaily.map(mappings.facebookPageDay.parse(net), ctx);
    expect(row).toMatchObject({
      followersGained: null,
      followersLost: null,
      followersNetChange: -3,
    });
    expect(mappings.facebookPageDay.safeParse(pageDay({ followersNetChange: 4 })).success).toBe(
      false,
    );
  });

  it("lands Instagram's parts, saves and total interactions, never as impressions", () => {
    const [row] = mappings.instagramAccountDaily.map(mappings.instagramDay.parse(igDay()), ctx);
    expect(row).toMatchObject({
      views: 3000,
      likes: 120,
      comments: 9,
      shares: 4,
      saves: 11,
      platformEngagements: 150,
      impressions: null,
      videoViews: null,
      clicks: null,
    });
    // Under 100 followers Meta has no follows: null, not 0.
    const [small] = mappings.instagramAccountDaily.map(
      mappings.instagramDay.parse(igDay({ followersGained: null, followersLost: null })),
      ctx,
    );
    expect(small).toMatchObject({ followersGained: null, followersLost: null });
  });

  it("names Instagram's media with Meta's permalink, kept only as an https address", () => {
    const names = (media: Record<string, unknown>[]) =>
      mappings.instagramAccountDaily.dimension
        ?.map(mappings.instagramDay.parse(igDay({ media })), ctx)
        .map((p) => (p as typeof socialPosts.$inferInsert).permalink);
    const media = (permalink?: string | null) =>
      post({ id: "18000000000000001", ...(permalink === undefined ? {} : { permalink }) });
    expect(
      names([
        media("https://www.instagram.com/p/DemoShortcode1/"),
        // Meta leaves it out of media flagged for copyright.
        media(null),
        // A row landed before the connector asked for it: nothing, so the stored one is kept.
        media(),
        media("javascript:alert(1)"),
        media(`https://www.instagram.com/p/${"x".repeat(2048)}/`),
      ]),
    ).toEqual(["https://www.instagram.com/p/DemoShortcode1/", null, null, null, null]);
  });

  it("refuses rows that don't fit", () => {
    for (const bad of [
      pageDay({ views: -1 }),
      pageDay({ accountId: "me" }),
      pageDay({ posts: [post({ format: "story" })] }),
      pageDay({ reactions: 1.5 }),
    ]) {
      expect(mappings.facebookPageDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [igDay({ saves: -2 }), igDay({ media: [post({ publishedAt: "today" })] })]) {
      expect(mappings.instagramDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const reach = mappings.instagramReachMonth.payload;
    expect(reach.safeParse({ date: "2026-02-28", accountId: IG, reach: 5 }).success).toBe(true);
    expect(reach.safeParse({ date: "2026-02-27", accountId: IG, reach: 5 }).success).toBe(false);
  });
});

describe.runIf(adminUrl)("Facebook Page and Instagram mappings, loaded", () => {
  const ws = randomUUID();
  const page = randomUUID();
  const insta = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const landAndLoad = async (
    provider: "facebook-pages" | "instagram",
    stream: string,
    rows: object[],
    w: { from: string; to: string } = window,
  ) => {
    const conn = provider === "facebook-pages" ? page : insta;
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: KEY }],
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
      sourceTz: "America/Los_Angeles",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_meta_organic_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Chicago",
        reportingCurrency: "USD",
      });
      for (const [id, provider] of [
        [page, "facebook-pages"],
        [insta, "instagram"],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId: brand,
          provider,
          externalAccountId: id === page ? PAGE : IG,
          name: provider,
        });
      }
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads a Page's days with the posts published on them", async () => {
    expect(
      await landAndLoad("facebook-pages", "page_daily", [
        pageDay({ posts: [post()] }),
        pageDay({
          date: "2026-03-02",
          posts: [post({ id: `${PAGE}_200000000000002`, text: null, format: "reel" })],
        }),
      ]),
    ).toBe(2);
    const posts = await select((tx) =>
      tx
        .select({ id: socialPosts.postId, title: socialPosts.title, format: socialPosts.format })
        .from(socialPosts)
        .orderBy(asc(socialPosts.postId)),
    );
    expect(posts).toEqual([
      { id: `${PAGE}_200000000000001`, title: "Spring drop is live", format: "image" },
      { id: `${PAGE}_200000000000002`, title: null, format: "reel" },
    ]);
  });

  it("fills the Page's past snapshot days from its follower total, restated like its days", async () => {
    const days = (followers: number) => [
      { date: "2026-03-01", accountId: PAGE, name: "Demo Page", followers },
      { date: "2026-03-02", accountId: PAGE, name: "Demo Page", followers: followers + 4 },
    ];
    await landAndLoad("facebook-pages", "page_followers", days(500));
    await landAndLoad("facebook-pages", "page_followers", days(510));
    const snapshots = await select((tx) =>
      tx
        .select({ date: socialAccountSnapshot.date, followers: socialAccountSnapshot.followers })
        .from(socialAccountSnapshot)
        .orderBy(asc(socialAccountSnapshot.date)),
    );
    expect(snapshots).toEqual([
      { date: "2026-03-01", followers: 510 },
      { date: "2026-03-02", followers: 514 },
    ]);
    const names = await select((tx) => tx.select().from(socialAccounts));
    expect(names).toEqual([expect.objectContaining({ accountId: PAGE, name: "Demo Page" })]);
  });

  it("lands each reach period on its own, never clearing another's", async () => {
    await landAndLoad("facebook-pages", "reach_day", [
      { date: "2026-03-01", accountId: PAGE, reach: 700 },
      { date: "2026-03-02", accountId: PAGE, reach: 650 },
    ]);
    await landAndLoad("facebook-pages", "reach_week", [
      { date: "2026-03-01", accountId: PAGE, reach: 3100 },
      { date: "2026-03-02", accountId: PAGE, reach: 3000 },
    ]);
    await landAndLoad("facebook-pages", "reach_days_28", [
      { date: "2026-03-02", accountId: PAGE, reach: 9000 },
    ]);
    // Restating the days leaves the weeks and 28 days as they were.
    await landAndLoad("facebook-pages", "reach_day", [
      { date: "2026-03-01", accountId: PAGE, reach: 710 },
    ]);
    // Instagram's month, dated on its last day.
    await landAndLoad(
      "instagram",
      "reach_month",
      [{ date: "2026-02-28", accountId: IG, reach: 12000 }],
      { from: "2026-02-01", to: "2026-02-28" },
    );
    const rows = await select((tx) =>
      tx
        .select({ period: socialReach.period, date: socialReach.date, reach: socialReach.reach })
        .from(socialReach)
        .orderBy(asc(socialReach.period), asc(socialReach.date)),
    );
    expect(rows).toEqual([
      { period: "day", date: "2026-03-01", reach: 710 },
      { period: "days_28", date: "2026-03-02", reach: 9000 },
      { period: "month", date: "2026-02-28", reach: 12000 },
      { period: "week", date: "2026-03-01", reach: 3100 },
      { period: "week", date: "2026-03-02", reach: 3000 },
    ]);
  });

  it("loads Instagram's days, its media and its snapshot", async () => {
    await landAndLoad("instagram", "account_daily", [
      igDay({ media: [post({ id: "18000000000000001", format: "carousel" })] }),
    ]);
    await landAndLoad(
      "instagram",
      "account_snapshot",
      [
        {
          date: "2026-03-04",
          accountId: IG,
          name: "Demo Shop",
          username: "demoshop",
          followers: 2400,
          mediaCount: 310,
        },
      ],
      { from: "2026-03-04", to: "2026-03-04" },
    );
    const day = await select((tx) =>
      tx
        .select({ saves: socialAccountDaily.saves, views: socialAccountDaily.views })
        .from(socialAccountDaily),
    );
    expect(day).toContainEqual({ saves: 11, views: 3000 });
    const accounts = await select((tx) =>
      tx
        .select({ id: socialAccounts.accountId, handle: socialAccounts.handle })
        .from(socialAccounts)
        .orderBy(asc(socialAccounts.accountId)),
    );
    expect(accounts).toContainEqual({ id: IG, handle: "@demoshop" });
  });

  it("stores an Instagram post's permalink, and keeps it when a later row has none", async () => {
    const id = "18000000000000002";
    const permalinks = () =>
      select((tx) =>
        tx
          .select({ permalink: socialPosts.permalink })
          .from(socialPosts)
          .where(eq(socialPosts.postId, id)),
      );
    await landAndLoad("instagram", "account_daily", [
      igDay({
        media: [
          post({ id, format: "reel", permalink: "https://www.instagram.com/reel/DemoReel1/" }),
        ],
      }),
    ]);
    expect(await permalinks()).toEqual([
      { permalink: "https://www.instagram.com/reel/DemoReel1/" },
    ]);
    // A row without one (landed before the connector asked) leaves the stored address alone.
    await landAndLoad("instagram", "account_daily", [
      igDay({ media: [post({ id, format: "reel" })] }),
    ]);
    expect(await permalinks()).toEqual([
      { permalink: "https://www.instagram.com/reel/DemoReel1/" },
    ]);
  });
});
