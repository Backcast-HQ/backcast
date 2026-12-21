// The LinkedIn page's post snapshots (ADR 0052) on the hand-built recordings: every post read once
// at its real age on a first read, then only the posts due by the schedule, each post's lifetime
// counters from the share statistics finder (shares and UGC posts asked for apart), a batch
// LinkedIn refuses for one post read again post by post, and a grant without the scope post
// statistics need skipping the snapshots instead of failing. Every id and number is made up.
import { AccessDeniedError, ReauthRequiredError, type StreamState } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import {
  connector,
  duePosts,
  listingWindow,
  postAccess,
  readCursor,
  snapshotDue,
  type PostRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type LinkedInRecording, replayLinkedIn } from "./replay.ts";

const ORG = "10000001";
const S = "urn:li:share:700000000000000000";
const UGC = "urn:li:ugcPost:7000000000000000003";
const all = recordings as LinkedInRecording[];
const stream = connector.streams.find((s) => s.name === "post_snapshots");

const state = (cursor: string | null): StreamState => ({
  cursor,
  backfilledFrom: null,
  lastSuccessAt: null,
  status: "ok",
  consecutiveFailures: 0,
  notBefore: null,
  lastFullAt: null,
  liveIdsAt: null,
  liveIdsTriedAt: null,
});

function watching(http: (req: Request) => Promise<Response>) {
  const seen: Request[] = [];
  return {
    seen,
    http: (req: Request) => {
      seen.push(req.clone());
      return http(req);
    },
  };
}

async function read(today: string, cursor: string | null = null, http = replayLinkedIn(all)) {
  if (!stream) throw new Error("no post_snapshots stream");
  const ctx = testContext({
    config: { organizationId: ORG },
    credentials: {
      clientId: "demo-client-id",
      clientSecret: "demo-client-secret",
      refreshToken: "demo-refresh-token",
      accessToken: "demo-access-token",
    },
    http,
  });
  const result = await stream.read(ctx, {
    window: { from: today, to: today },
    mode: "incremental",
    state: cursor === null ? null : state(cursor),
  });
  return { rows: result.rows as unknown as Record<string, unknown>[], cursor: result.cursor };
}

const seeded = (day: string) => JSON.stringify({ seededOn: day, denied: null });

/** The share statistics finder refused with 403, and the token's scopes as introspection says. */
function refusingStats(scopes: string | null) {
  const replay = replayLinkedIn(all);
  return async (req: Request) => {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/oauth/v2/introspectToken")) {
      return scopes === null
        ? new Response("", { status: 500 })
        : Response.json({ active: true, client_id: "demo-client-id", scope: scopes });
    }
    if (url.pathname.endsWith("/organizationalEntityShareStatistics")) {
      return Response.json(
        { status: 403, serviceErrorCode: 100, message: "Not enough permissions to access" },
        { status: 403 },
      );
    }
    return replay(req);
  };
}

describe("LinkedIn post snapshots", () => {
  it("reads every post once on a first read, at its real age, with its lifetime counters", async () => {
    const { rows, cursor } = await read("2026-12-07");
    // The dark post and the draft aren't organic posts; the September post is 96 days old.
    expect(rows.map((r) => [r.postId, r.publishedDate, r.ageDays])).toEqual([
      [`${S}0`, "2026-09-02", 96],
      [`${S}1`, "2026-11-20", 17],
      [`${S}2`, "2026-11-20", 17],
      [`${S}6`, "2026-11-25", 12],
      [UGC, "2026-11-21", 16],
    ]);
    expect(rows[1]).toEqual({
      date: "2026-12-07",
      accountId: ORG,
      postId: `${S}1`,
      publishedDate: "2026-11-20",
      ageDays: 17,
      post: {
        id: `${S}1`,
        text: "Spring drop is live #newcolors with Demo Outlet (today only)",
        publishedAt: "2026-11-20T08:15:00.000Z",
        format: "carousel",
      },
      impressions: 1520,
      reach: 990,
      clicks: 84,
      likes: 41,
      comments: 7,
      shares: 3,
    });
    // LinkedIn leaves `shareCount` out of a post no one reposted.
    expect(rows.find((r) => r.postId === `${S}2`)).toMatchObject({ shares: 0, clicks: 122 });
    expect(rows.find((r) => r.postId === UGC)).toMatchObject({
      impressions: 2310,
      reach: 1480,
      post: expect.objectContaining({ format: "video" }),
    });
    expect(readCursor(cursor)).toEqual({ seededOn: "2026-12-07", denied: null });
  });

  it("asks for shares and UGC posts apart, by URN lists, with no time range", async () => {
    const { seen, http } = watching(replayLinkedIn(all));
    await read("2026-12-07", null, http);
    const stats = seen
      .map((r) => r.url)
      .filter((u) => u.includes("organizationalEntityShareStatistics"));
    expect(stats).toEqual([
      "https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A10000001&shares=List(urn%3Ali%3Ashare%3A7000000000000000000,urn%3Ali%3Ashare%3A7000000000000000001,urn%3Ali%3Ashare%3A7000000000000000002,urn%3Ali%3Ashare%3A7000000000000000006)",
      "https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A10000001&ugcPosts=List(urn%3Ali%3AugcPost%3A7000000000000000003)",
    ]);
  });

  it("then reads only the posts due: their first 30 days, and days 60 and 90", async () => {
    // On 2026-12-21 the posts are 31, 31, 26 and 30 days old: the 31-day-old ones are skipped.
    const { rows } = await read("2026-12-21", seeded("2026-12-07"));
    expect(rows.map((r) => [r.postId, r.ageDays])).toEqual([
      [`${S}6`, 26],
      [UGC, 30],
    ]);
    // Day 90 of the September post, with the November posts in their first 30 days.
    const ninety = await read("2026-12-01", seeded("2026-11-28"));
    expect(ninety.rows.map((r) => [r.postId, r.ageDays])).toEqual([
      [`${S}0`, 90],
      [`${S}1`, 11],
      [`${S}2`, 11],
      [`${S}6`, 6],
      [UGC, 10],
    ]);
    // Day 60 of the first two November posts.
    const sixty = await read("2027-01-19", seeded("2026-12-07"));
    expect(sixty.rows.map((r) => [r.postId, r.ageDays])).toEqual([
      [`${S}1`, 60],
      [`${S}2`, 60],
    ]);
  });

  it("lists every post again on a second read the day it first read them, so the day's rows stay one set", async () => {
    const again = await read("2026-12-07", seeded("2026-12-07"));
    expect(again.rows).toHaveLength(5);
    expect(listingWindow("2026-12-07", true)).toEqual({ from: "2025-12-09", to: "2026-12-07" });
    expect(listingWindow("2026-12-07", false)).toEqual({ from: "2026-09-08", to: "2026-12-07" });
  });

  it("keeps the schedule: daily to 30 days, then 60 and 90, never after", () => {
    const due = [0, 1, 7, 30, 31, 59, 60, 61, 89, 90, 91, 365].filter(snapshotDue);
    expect(due).toEqual([0, 1, 7, 30, 60, 90]);
    const post = (id: string, publishedAt: string): PostRow => ({
      id,
      text: null,
      publishedAt,
      format: "status",
    });
    const posts = new Map([
      [
        "x",
        [
          post("urn:li:share:1", "2026-01-10T20:00:00Z"),
          post("urn:li:share:2", "2026-09-08T23:30:00Z"),
        ],
      ],
      ["y", [post("urn:li:share:3", "2026-12-07T00:10:00Z")]],
    ]);
    expect(duePosts(posts, "2026-12-07", false).map((d) => [d.post.id, d.ageDays])).toEqual([
      ["urn:li:share:2", 90],
      ["urn:li:share:3", 0],
    ]);
    // A first read takes every post, older than 90 days too, at its real age.
    expect(duePosts(posts, "2026-12-07", true).map((d) => [d.post.id, d.ageDays])).toEqual([
      ["urn:li:share:1", 331],
      ["urn:li:share:2", 90],
      ["urn:li:share:3", 0],
    ]);
  });

  it("reads a batch LinkedIn refuses for one post again post by post, leaving that post out", async () => {
    const replay = replayLinkedIn(all);
    const flaky = async (req: Request) => {
      if (decodeURIComponent(req.url).includes(`${S}2`)) {
        return Response.json(
          { status: 400, message: "Invalid share urn", serviceErrorCode: 100 },
          { status: 400 },
        );
      }
      return replay(req);
    };
    const { rows } = await read("2026-12-07", null, flaky);
    expect(rows.map((r) => r.postId)).toEqual([`${S}0`, `${S}1`, `${S}6`, UGC]);
  });

  it("skips the snapshots when the grant lacks r_organization_social, and says what to grant", async () => {
    const { rows, cursor } = await read(
      "2026-12-07",
      null,
      refusingStats("rw_organization_admin,r_basicprofile"),
    );
    expect(rows).toEqual([]);
    expect(postAccess(cursor)).toEqual({ ok: false, grant: ["r_organization_social"] });
    // Granted later, the next read is a first read.
    expect(readCursor(cursor).seededOn).toBeNull();
    expect(postAccess(seeded("2026-12-07"))).toEqual({ ok: true });
    expect(postAccess(null)).toEqual({ ok: true });
  });

  it("keeps a first read's day when a later grant loses the scope", async () => {
    const { cursor } = await read(
      "2026-12-21",
      seeded("2026-12-07"),
      refusingStats("rw_organization_admin,r_basicprofile"),
    );
    expect(readCursor(cursor)).toEqual({
      seededOn: "2026-12-07",
      denied: ["r_organization_social"],
    });
  });

  it("fails as lost access to the page when every scope is still there, or LinkedIn won't say", async () => {
    const every = "r_organization_social,rw_organization_admin,r_basicprofile";
    await expect(read("2026-12-07", null, refusingStats(every))).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(read("2026-12-07", null, refusingStats(null))).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("still asks for a fresh sign-in when the token itself is dead", async () => {
    const dead = async () =>
      Response.json({ status: 401, message: "Invalid access token" }, { status: 401 });
    await expect(read("2026-12-07", null, dead)).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("lands rows the warehouse mapping accepts, impressions and reach included", async () => {
    const { rows } = await read("2026-12-07");
    for (const row of rows) {
      expect(mappings.postSnapshot.safeParse(row).success, String(row.postId)).toBe(true);
    }
    const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
    const [landed] = mappings.linkedinPostSnapshots.map(mappings.postSnapshot.parse(rows[1]), ctx);
    expect(landed).toMatchObject({
      postId: `${S}1`,
      impressions: 1520,
      reach: 990,
      clicks: 84,
      likes: 41,
      comments: 7,
      shares: 3,
      views: null,
      videoViews: null,
      saves: null,
      platformEngagements: null,
    });
  });
});
