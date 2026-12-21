// Post snapshots (ADR 0052): a Facebook, Instagram or LinkedIn post's counters land as read on the
// day, with its age, and name the post; re-reading a day replaces that day's rows and keeps the others; and
// YouTube's come from its per-video days as running totals from each video's publish day, at each
// snapshot age, recomputed when the days are restated. Ids are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialPosts,
  socialPostSnapshot,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination, SNAPSHOT_AGES } from "../src/index.ts";

const PAGE = "100000000000001";
const ORG = "10000001";
const LINKEDIN_POST = "urn:li:share:7000000000000000001";
const CHANNEL = "UCexampleexampleexample1";
const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/Los_Angeles",
};

const snapshot = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-08",
  accountId: PAGE,
  postId: `${PAGE}_200000000000001`,
  publishedDate: "2026-03-01",
  ageDays: 7,
  post: {
    id: `${PAGE}_200000000000001`,
    text: "Spring drop is live",
    publishedAt: "2026-03-01T17:00:00Z",
    format: "image",
  },
  views: 1800,
  reach: 1200,
  videoViews: null,
  clicks: 30,
  likes: 60,
  comments: 6,
  shares: 4,
  saves: null,
  platformEngagements: null,
  ...over,
});

describe("post snapshot mappings", () => {
  it("lands a post's counters as read, and null for what the platform doesn't report", () => {
    const [row] = mappings.facebookPostSnapshots.map(mappings.postSnapshot.parse(snapshot()), ctx);
    expect(row).toMatchObject({
      date: "2026-03-08",
      publishedDate: "2026-03-01",
      ageDays: 7,
      views: 1800,
      reach: 1200,
      likes: 60,
      saves: null,
      impressions: null,
      watchMinutes: null,
    });
  });

  it("lands a LinkedIn post's impressions and reach, and leaves what LinkedIn doesn't give null", () => {
    const linkedin = {
      date: "2026-03-08",
      accountId: ORG,
      postId: LINKEDIN_POST,
      publishedDate: "2026-03-01",
      ageDays: 7,
      post: {
        id: LINKEDIN_POST,
        text: "Read the field guide",
        publishedAt: "2026-03-01T16:00:00.000Z",
        format: "document",
      },
      impressions: 860,
      reach: 610,
      clicks: 122,
      likes: 12,
      comments: 1,
      shares: 0,
    };
    const [row] = mappings.linkedinPostSnapshots.map(mappings.postSnapshot.parse(linkedin), {
      ...ctx,
      sourceTz: "UTC",
    });
    expect(row).toMatchObject({
      accountId: ORG,
      postId: LINKEDIN_POST,
      impressions: 860,
      reach: 610,
      clicks: 122,
      likes: 12,
      comments: 1,
      shares: 0,
      views: null,
      videoViews: null,
      saves: null,
      platformEngagements: null,
      watchMinutes: null,
    });
    expect(mappings.linkedinPostSnapshots.provider).toBe("linkedin-pages");
    for (const format of ["poll", "reshare", "document"]) {
      const post = { ...linkedin.post, format };
      expect(mappings.postSnapshot.safeParse({ ...linkedin, post }).success, format).toBe(true);
    }
    expect(mappings.postSnapshot.safeParse({ ...linkedin, impressions: -1 }).success).toBe(false);
  });

  it("refuses rows that don't fit", () => {
    for (const bad of [
      snapshot({ ageDays: 6 }),
      snapshot({ views: -1 }),
      snapshot({ postId: "another" }),
      snapshot({ accountId: "me" }),
    ]) {
      expect(mappings.postSnapshot.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("snapshots daily to 30 days, then at 60 and 90", () => {
    expect(SNAPSHOT_AGES).toHaveLength(33);
    expect(SNAPSHOT_AGES.slice(-3)).toEqual([30, 60, 90]);
  });
});

describe.runIf(adminUrl)("post snapshot mappings, loaded", () => {
  const ws = randomUUID();
  const page = randomUUID();
  const channel = randomUUID();
  const org = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    provider: "facebook-pages" | "youtube" | "linkedin-pages",
    stream: string,
    key: string[],
    rows: object[],
    window: { from: string; to: string },
  ) => {
    const conn = { "facebook-pages": page, youtube: channel, "linkedin-pages": org }[provider];
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor(provider, stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Los_Angeles",
    });
  };
  const snapshots = (conn: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          post: socialPostSnapshot.postId,
          date: socialPostSnapshot.date,
          age: socialPostSnapshot.ageDays,
          views: socialPostSnapshot.views,
          videoViews: socialPostSnapshot.videoViews,
          likes: socialPostSnapshot.likes,
        })
        .from(socialPostSnapshot)
        .where(eq(socialPostSnapshot.connectionId, conn))
        .orderBy(asc(socialPostSnapshot.postId), asc(socialPostSnapshot.date)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_post_snapshot_mappings");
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
        [channel, "youtube"],
        [org, "linkedin-pages"],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId: brand,
          provider,
          externalAccountId: provider,
          name: provider,
        });
      }
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lands a day's snapshots and names the post; re-reading the day replaces only that day", async () => {
    const KEY = ["accountId", "postId"];
    const day = (date: string, ageDays: number, views: number) =>
      snapshot({ date, ageDays, views });
    await landAndLoad("facebook-pages", "post_snapshots", KEY, [day("2026-03-07", 6, 1500)], {
      from: "2026-03-07",
      to: "2026-03-07",
    });
    await landAndLoad("facebook-pages", "post_snapshots", KEY, [day("2026-03-08", 7, 1800)], {
      from: "2026-03-08",
      to: "2026-03-08",
    });
    await landAndLoad("facebook-pages", "post_snapshots", KEY, [day("2026-03-08", 7, 1850)], {
      from: "2026-03-08",
      to: "2026-03-08",
    });
    expect((await snapshots(page)).map((r) => [r.date, r.age, r.views])).toEqual([
      ["2026-03-07", 6, 1500],
      ["2026-03-08", 7, 1850],
    ]);
    const named = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ title: socialPosts.title, format: socialPosts.format })
        .from(socialPosts)
        .where(eq(socialPosts.connectionId, page)),
    );
    expect(named).toEqual([{ title: "Spring drop is live", format: "image" }]);
  });

  it("lands a LinkedIn post's impressions and reach, and names it with its LinkedIn format", async () => {
    const day = {
      date: "2026-03-08",
      accountId: ORG,
      postId: LINKEDIN_POST,
      publishedDate: "2026-03-01",
      ageDays: 7,
      post: {
        id: LINKEDIN_POST,
        text: "Quick poll for the team",
        publishedAt: "2026-03-01T15:00:00.000Z",
        format: "poll",
      },
      impressions: 640,
      reach: 455,
      clicks: 18,
      likes: 9,
      comments: 14,
      shares: 0,
    };
    await landAndLoad("linkedin-pages", "post_snapshots", ["accountId", "postId"], [day], {
      from: "2026-03-08",
      to: "2026-03-08",
    });
    const landed = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          impressions: socialPostSnapshot.impressions,
          reach: socialPostSnapshot.reach,
          views: socialPostSnapshot.views,
          comments: socialPostSnapshot.comments,
          format: socialPosts.format,
        })
        .from(socialPostSnapshot)
        .innerJoin(
          socialPosts,
          and(
            eq(socialPosts.connectionId, socialPostSnapshot.connectionId),
            eq(socialPosts.postId, socialPostSnapshot.postId),
          ),
        )
        .where(eq(socialPostSnapshot.connectionId, org)),
    );
    expect(landed).toEqual([
      { impressions: 640, reach: 455, views: null, comments: 14, format: "poll" },
    ]);
  });

  it("builds YouTube's snapshots as running totals of each video's days, restated with them", async () => {
    const KEY = ["channelId", "videoId"];
    const videoDay = (date: string, videoId: string, publishedAt: string, views: number) => ({
      date,
      channelId: CHANNEL,
      videoId,
      folded: false,
      views,
      watchMinutes: "10",
      likes: 1,
      comments: 0,
      shares: 0,
      subscribersGained: 0,
      subscribersLost: 0,
      title: videoId,
      publishedAt,
      format: "video",
      durationSeconds: 60,
    });
    const days = (from: number, to: number, views: (d: number) => number) =>
      Array.from({ length: to - from + 1 }, (_, i) => {
        const d = from + i;
        const date = `2026-03-${String(d).padStart(2, "0")}`;
        return [
          // Published the evening of March 2, Pacific (March 3 UTC).
          videoDay(date, "newvideo001", "2026-03-03T04:00:00Z", views(d)),
          // Published before the first day read: its running total wouldn't be whole.
          videoDay(date, "oldvideo001", "2026-02-01T16:00:00Z", 5),
        ];
      }).flat();
    await landAndLoad(
      "youtube",
      "video_daily",
      KEY,
      days(2, 12, (d) => (d < 2 ? 0 : 10)),
      { from: "2026-03-01", to: "2026-03-12" },
    );
    const first = await snapshots(channel);
    expect(first.every((r) => r.post === "newvideo001")).toBe(true);
    // Ages 0 to 10, March 2 to 12: 10 views a day, added up.
    expect(first.map((r) => [r.date, r.age, r.videoViews, r.likes])).toEqual(
      Array.from({ length: 11 }, (_, age) => [
        `2026-03-${String(2 + age).padStart(2, "0")}`,
        age,
        10 * (age + 1),
        age + 1,
      ]),
    );
    expect(first.every((r) => r.views === null)).toBe(true);
    // The last week restated at 20 a day: every snapshot from then on follows.
    await landAndLoad(
      "youtube",
      "video_daily",
      KEY,
      days(6, 12, () => 20),
      { from: "2026-03-06", to: "2026-03-12" },
    );
    const again = await snapshots(channel);
    expect(again.find((r) => r.date === "2026-03-05")?.videoViews).toBe(40);
    expect(again.find((r) => r.date === "2026-03-06")?.videoViews).toBe(60);
    expect(again.find((r) => r.date === "2026-03-12")?.videoViews).toBe(180);
  });
});
