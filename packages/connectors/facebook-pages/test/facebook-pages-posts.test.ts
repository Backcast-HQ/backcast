// The Facebook Page's post snapshots (ADR 0052) on the hand-built recordings: every post read once
// at its real age on a first read, then only the posts due by the schedule, each post's lifetime
// counters, a batch Meta refuses for one post read again post by post, and a grant without post
// insights skipping the snapshots instead of failing. Every id and number is made up.
import { ReauthRequiredError, type StreamState } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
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
import { type GraphRecording, replayGraph } from "./replay.ts";

const PAGE = "100000000000001";
const P = `${PAGE}_2000000000000`;
const all = recordings as GraphRecording[];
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

async function read(today: string, cursor: string | null = null, http = replayGraph(all)) {
  if (!stream) throw new Error("no post_snapshots stream");
  const ctx = testContext({
    config: { pageId: PAGE },
    credentials: { accessToken: "demo-user-token" },
    http,
    accountTimeZone: "America/Los_Angeles",
  });
  const result = await stream.read(ctx, {
    window: { from: today, to: today },
    mode: "incremental",
    state: cursor === null ? null : state(cursor),
  });
  return { rows: result.rows as unknown as Record<string, unknown>[], cursor: result.cursor };
}

const seeded = (day: string) => JSON.stringify({ seededOn: day, denied: null });

describe("Facebook post snapshots", () => {
  it("reads every post once on a first read, at its real age, with its lifetime counters", async () => {
    const { rows, cursor } = await read("2026-12-07");
    expect(rows.map((r) => [r.postId, r.publishedDate, r.ageDays])).toEqual([
      [`${P}11`, "2026-11-20", 17],
      [`${P}12`, "2026-11-20", 17],
      [`${P}13`, "2026-11-25", 12],
      [`${P}14`, "2026-11-24", 13],
      [`${P}15`, "2026-12-02", 5],
    ]);
    expect(rows[0]).toMatchObject({
      date: "2026-12-07",
      accountId: PAGE,
      views: 1840,
      reach: 1210,
      likes: 62,
      clicks: 37,
      comments: 6,
      shares: 4,
      saves: null,
      videoViews: null,
      platformEngagements: null,
      post: { id: `${P}11`, format: "image", text: "Spring drop is live. Shop the new colors." },
    });
    // Meta leaves `shares` out of a post no one shared.
    expect(rows.find((r) => r.postId === `${P}13`)).toMatchObject({ shares: 0, likes: 18 });
    expect(readCursor(cursor)).toEqual({ seededOn: "2026-12-07", denied: null });
  });

  it("then reads only the posts due: their first 30 days, and days 60 and 90", async () => {
    // On 2026-12-21 the posts are 31, 26, 27 and 19 days old: the 31-day-old ones are skipped.
    const { rows } = await read("2026-12-21", seeded("2026-12-07"));
    expect(rows.map((r) => [r.postId, r.ageDays])).toEqual([
      [`${P}13`, 26],
      [`${P}14`, 27],
      [`${P}15`, 19],
    ]);
    // Day 60 of the first two posts.
    const sixty = await read("2027-01-19", seeded("2026-12-07"));
    expect(sixty.rows.map((r) => [r.postId, r.ageDays])).toEqual([
      [`${P}11`, 60],
      [`${P}12`, 60],
    ]);
  });

  it("lists every post again on a second read the day it first read them, so the day's rows stay one set", async () => {
    const again = await read("2026-12-07", seeded("2026-12-07"));
    expect(again.rows).toHaveLength(5);
    expect(listingWindow("2026-12-07", true)).toEqual({ from: "2024-12-08", to: "2026-12-07" });
    expect(listingWindow("2026-12-07", false)).toEqual({ from: "2026-09-08", to: "2026-12-07" });
  });

  it("keeps the schedule: daily to 30 days, then 60 and 90, never after", () => {
    const due = [0, 1, 7, 30, 31, 59, 60, 61, 89, 90, 91, 365].filter(snapshotDue);
    expect(due).toEqual([0, 1, 7, 30, 60, 90]);
    const post = (id: string, publishedAt: string): PostRow => ({
      id,
      text: null,
      publishedAt,
      format: "image",
    });
    const posts = new Map([
      ["x", [post("old", "2026-01-10T20:00:00Z"), post("ninety", "2026-09-08T20:00:00Z")]],
      ["y", [post("today", "2026-12-07T09:00:00Z")]],
    ]);
    const tz = "America/Los_Angeles";
    expect(duePosts(posts, "2026-12-07", tz, false).map((d) => [d.post.id, d.ageDays])).toEqual([
      ["ninety", 90],
      ["today", 0],
    ]);
    // A first read takes every post, older than 90 days too, at its real age.
    expect(duePosts(posts, "2026-12-07", tz, true).map((d) => [d.post.id, d.ageDays])).toEqual([
      ["ninety", 90],
      ["old", 331],
      ["today", 0],
    ]);
  });

  it("reads a batch Meta refuses for one post again post by post, leaving that post out", async () => {
    const refusing = all.map((r) => r);
    const http = replayGraph(refusing);
    const flaky = async (req: Request) => {
      const ids = new URL(req.url).searchParams.get("ids");
      if (ids?.includes(`${P}14`)) {
        return Response.json(
          { error: { message: "(#100) Insights not available for this post", code: 100 } },
          { status: 400 },
        );
      }
      return http(req);
    };
    const { rows } = await read("2026-12-07", null, flaky);
    expect(rows.map((r) => r.postId)).toEqual([`${P}11`, `${P}12`, `${P}13`, `${P}15`]);
  });

  it("skips the snapshots when the grant can't read post insights, and says what to grant", async () => {
    const denied = async (req: Request) => {
      if (new URL(req.url).searchParams.has("ids")) {
        return Response.json(
          {
            error: {
              message: "(#10) This endpoint requires the 'read_insights' permission.",
              type: "OAuthException",
              code: 10,
            },
          },
          { status: 403 },
        );
      }
      return replayGraph(all)(req);
    };
    const { rows, cursor } = await read("2026-12-07", null, denied);
    expect(rows).toEqual([]);
    expect(postAccess(cursor)).toEqual({
      ok: false,
      grant: ["pages_read_engagement", "read_insights"],
    });
    // Granted later, the next read is a first read.
    expect(readCursor(cursor).seededOn).toBeNull();
    expect(postAccess(seeded("2026-12-07"))).toEqual({ ok: true });
    expect(postAccess(null)).toEqual({ ok: true });
  });

  it("still asks for a fresh sign-in when the token itself is dead", async () => {
    const dead = async () =>
      Response.json(
        { error: { message: "Error validating access token", code: 190 } },
        { status: 401 },
      );
    await expect(read("2026-12-07", null, dead)).rejects.toBeInstanceOf(ReauthRequiredError);
  });
});
