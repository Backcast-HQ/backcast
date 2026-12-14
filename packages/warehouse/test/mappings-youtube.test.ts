// The YouTube mappings: subscribers land as followers, what YouTube doesn't report stays null, the
// top videos land with their names and a folded (other), and a later totals load recomputes
// (other) from the restated day.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPostDaily,
  socialPosts,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const CHANNEL = "UCexampleexampleexample1";
const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/Los_Angeles",
};

const day = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-01",
  channelId: CHANNEL,
  views: 100,
  watchMinutes: "250.5",
  likes: 5,
  comments: 1,
  shares: 2,
  subscribersGained: 4,
  subscribersLost: 1,
  ...over,
});
const video = (over: Record<string, unknown> = {}) => ({
  ...day({ views: 80, watchMinutes: "200" }),
  videoId: "aaaaaaaaaa1",
  folded: false,
  title: "A video",
  publishedAt: "2026-02-20T16:00:00Z",
  format: "video",
  durationSeconds: 600,
  ...over,
});
const other = (over: Record<string, unknown> = {}) =>
  video({
    videoId: "(other)",
    folded: true,
    title: null,
    publishedAt: null,
    format: null,
    durationSeconds: null,
    ...over,
  });

/** The connector's stream keys (packages/connectors/youtube), as the raw landing uses them. */
const KEYS: Record<string, string[]> = {
  channel_daily: ["channelId"],
  video_daily: ["channelId", "videoId"],
  channel_snapshot: ["channelId"],
  traffic_daily: ["channelId", "trafficSource", "contentType"],
};

describe("youtube mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("lands subscribers as followers, and what YouTube doesn't report as null", () => {
    const [row] = mappings.youtubeChannelDaily.map(mappings.channelDaily.parse(day()), ctx);
    expect(row).toMatchObject({
      accountId: CHANNEL,
      sourceTz: "America/Los_Angeles",
      videoViews: 100,
      watchMinutes: "250.5",
      followersGained: 4,
      followersLost: 1,
      impressions: null,
      clicks: null,
      followersGainedPaid: null,
      followersNetChange: null,
    });
  });

  it("lands traffic sources with their content type, and refuses YouTube's raw spellings", () => {
    const traffic = {
      date: "2026-03-01",
      channelId: CHANNEL,
      trafficSource: "yt_search",
      contentType: "short",
      views: 40,
      watchMinutes: "12.5",
    };
    const [row] = mappings.youtubeTrafficDaily.map(mappings.trafficDaily.parse(traffic), ctx);
    expect(row).toMatchObject({
      accountId: CHANNEL,
      trafficSource: "yt_search",
      contentType: "short",
      sourceTz: "America/Los_Angeles",
      videoViews: 40,
      watchMinutes: "12.5",
    });
    for (const bad of [
      { trafficSource: "YT_SEARCH" },
      { contentType: "SHORTS" },
      { views: -1 },
      { watchMinutes: "-1" },
    ]) {
      expect(mappings.trafficDaily.safeParse({ ...traffic, ...bad }).success).toBe(false);
    }
  });

  it("lets only (other) go below zero, and only (other) fold", () => {
    expect(mappings.videoDaily.safeParse(other({ views: -3, watchMinutes: "-1.5" })).success).toBe(
      true,
    );
    for (const bad of [
      video({ views: -1 }),
      video({ watchMinutes: "-1" }),
      video({ folded: true }),
      other({ folded: false }),
      video({ format: "reel" }),
    ]) {
      expect(mappings.videoDaily.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [day({ views: -1 }), day({ channelId: "MINE" }), day({ likes: 1.5 })]) {
      expect(mappings.channelDaily.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("youtube mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const landAndLoad = async (
    stream: string,
    rows: object[],
    w: { from: string; to: string } = window,
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: KEYS[stream] ?? [] }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("youtube", stream);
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
    db = await migratedDatabase("backcast_wh_youtube_mappings");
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
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "youtube",
        externalAccountId: CHANNEL,
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the channel's days and top videos, with the videos' names", async () => {
    expect(await landAndLoad("channel_daily", [day(), day({ date: "2026-03-02" })])).toBe(2);
    expect(
      await landAndLoad("video_daily", [
        video(),
        other({ views: 20, watchMinutes: "50.5", likes: 0, comments: 0, shares: 0 }),
        video({ date: "2026-03-02", views: 30, watchMinutes: "60", format: "short" }),
        other({ date: "2026-03-02", views: 70, watchMinutes: "190.5" }),
      ]),
    ).toBe(4);
    const posts = await select((tx) => tx.select().from(socialPosts));
    // (other) is no post; the latest row's format wins.
    expect(posts).toEqual([
      expect.objectContaining({
        postId: "aaaaaaaaaa1",
        accountId: CHANNEL,
        title: "A video",
        format: "short",
        durationSeconds: 600,
      }),
    ]);
  });

  it("recomputes (other) when the channel's days are restated", async () => {
    // YouTube removed invalid views on the 2nd after the video stream last read it.
    await landAndLoad("channel_daily", [day(), day({ date: "2026-03-02", views: 25, likes: 2 })]);
    const folded = await select((tx) =>
      tx
        .select({
          date: socialPostDaily.date,
          views: socialPostDaily.videoViews,
          likes: socialPostDaily.likes,
        })
        .from(socialPostDaily)
        // Listed first, then (other): no collation decides the order.
        .orderBy(asc(socialPostDaily.date), asc(socialPostDaily.folded)),
    );
    expect(folded).toEqual([
      { date: "2026-03-01", views: 80, likes: 5 },
      { date: "2026-03-01", views: 20, likes: 0 },
      { date: "2026-03-02", views: 30, likes: 5 },
      { date: "2026-03-02", views: -5, likes: -3 },
    ]);
    const totals = await select((tx) =>
      tx
        .select({ views: socialAccountDaily.videoViews })
        .from(socialAccountDaily)
        .orderBy(asc(socialAccountDaily.date)),
    );
    expect(totals).toEqual([{ views: 100 }, { views: 25 }]);
  });

  it("loads the snapshot with the channel's name and handle", async () => {
    const today = { from: "2026-03-04", to: "2026-03-04" };
    const snap = {
      date: "2026-03-04",
      channelId: CHANNEL,
      name: "Example Channel",
      handle: "@examplechannel",
      subscribers: 12300,
      videos: 210,
    };
    expect(await landAndLoad("channel_snapshot", [snap], today)).toBe(1);
    expect(await select((tx) => tx.select().from(socialAccountSnapshot))).toEqual([
      expect.objectContaining({
        date: "2026-03-04",
        accountId: CHANNEL,
        followers: 12300,
        posts: 210,
      }),
    ]);
    // A hidden count is no data, and the name stays.
    await landAndLoad("channel_snapshot", [{ ...snap, subscribers: null, name: null }], today);
    expect(await select((tx) => tx.select().from(socialAccountSnapshot))).toEqual([
      expect.objectContaining({ followers: null }),
    ]);
    expect(await select((tx) => tx.select().from(socialAccounts))).toEqual([
      expect.objectContaining({
        accountId: CHANNEL,
        name: "Example Channel",
        handle: "@examplechannel",
      }),
    ]);
  });
});
