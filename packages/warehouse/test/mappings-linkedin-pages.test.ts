// The LinkedIn Pages mappings (ADR 0022): impressions, clicks, reactions, comments and shares land
// in their own columns; the organic gain lands as the net change, which may be negative, beside the
// paid gain, with gains and losses null; what LinkedIn doesn't report stays null; posts land in
// wh.social_posts by their URN; the follower total lands as the day's snapshot with the page's
// names. Ids are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ORG = "10000001";
const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };

const day = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-01",
  accountId: ORG,
  impressions: 640,
  clicks: 31,
  likes: 18,
  comments: 3,
  shares: 2,
  followersNetChange: -1,
  followersGainedPaid: 2,
  posts: [],
  ...over,
});
const post = (over: Record<string, unknown> = {}) => ({
  id: "urn:li:share:7000000000000000001",
  text: "Spring drop is live #newcolors",
  publishedAt: "2026-03-01T08:15:00.000Z",
  format: "carousel",
  ...over,
});

describe("LinkedIn Pages mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands the share statistics, and the organic gain as a net change beside paid gains", () => {
    const [row] = mappings.linkedinPageDaily.map(mappings.linkedinPageDay.parse(day()), ctx);
    expect(row).toMatchObject({
      accountId: ORG,
      sourceTz: "UTC",
      impressions: 640,
      clicks: 31,
      likes: 18,
      comments: 3,
      shares: 2,
      followersGained: null,
      followersLost: null,
      followersNetChange: -1,
      followersGainedPaid: 2,
      views: null,
      videoViews: null,
      watchMinutes: null,
      saves: null,
      platformEngagements: null,
    });
  });

  it("refuses rows that don't fit", () => {
    for (const bad of [
      day({ impressions: -1 }),
      day({ accountId: "urn:li:organization:10000001" }),
      day({ followersGainedPaid: -2 }),
      day({ likes: null }),
      day({ posts: [post({ id: "7000000000000000001" })] }),
      day({ posts: [post({ format: "story" })] }),
    ]) {
      expect(mappings.linkedinPageDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("LinkedIn Pages mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (stream: string, rows: object[], w: { from: string; to: string }) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: ["accountId"] }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("linkedin-pages", stream);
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
    db = await migratedDatabase("backcast_wh_linkedin_pages_mappings");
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
        provider: "linkedin-pages",
        externalAccountId: ORG,
        name: "LinkedIn Pages",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the page's days, a negative net change included, with the posts published on them", async () => {
    const window = { from: "2026-03-01", to: "2026-03-02" };
    expect(
      await landAndLoad(
        "page_daily",
        [
          day({ posts: [post()] }),
          day({
            date: "2026-03-02",
            followersNetChange: 4,
            posts: [
              post({ id: "urn:li:ugcPost:7000000000000000002", text: null, format: "video" }),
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
          impressions: socialAccountDaily.impressions,
          net: socialAccountDaily.followersNetChange,
          gained: socialAccountDaily.followersGained,
        })
        .from(socialAccountDaily)
        .orderBy(asc(socialAccountDaily.date)),
    );
    expect(days).toEqual([
      { date: "2026-03-01", impressions: 640, net: -1, gained: null },
      { date: "2026-03-02", impressions: 640, net: 4, gained: null },
    ]);
    const posts = await select((tx) =>
      tx
        .select({ id: socialPosts.postId, title: socialPosts.title, format: socialPosts.format })
        .from(socialPosts)
        .orderBy(asc(socialPosts.postId)),
    );
    expect(posts).toEqual([
      {
        id: "urn:li:share:7000000000000000001",
        title: "Spring drop is live #newcolors",
        format: "carousel",
      },
      { id: "urn:li:ugcPost:7000000000000000002", title: null, format: "video" },
    ]);
  });

  it("loads the follower total as the day's snapshot, with the page's names", async () => {
    await landAndLoad(
      "page_followers",
      [
        {
          date: "2026-03-04",
          accountId: ORG,
          name: "Demo Company",
          handle: "demo-company",
          followers: 5321,
        },
      ],
      { from: "2026-03-04", to: "2026-03-04" },
    );
    const snapshots = await select((tx) =>
      tx
        .select({
          date: socialAccountSnapshot.date,
          followers: socialAccountSnapshot.followers,
          posts: socialAccountSnapshot.posts,
        })
        .from(socialAccountSnapshot),
    );
    expect(snapshots).toEqual([{ date: "2026-03-04", followers: 5321, posts: null }]);
    const names = await select((tx) => tx.select().from(socialAccounts));
    expect(names).toEqual([
      expect.objectContaining({ accountId: ORG, name: "Demo Company", handle: "demo-company" }),
    ]);
  });
});
