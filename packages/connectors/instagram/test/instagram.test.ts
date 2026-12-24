// The Instagram connector's reads, on the hand-built recordings: a day as one total_value request
// per group of metrics, follows and unfollows by follow_type (none under 100 followers), reach as a
// daily series and over each whole Monday-to-Sunday week and calendar month, media by the Pacific
// day it was published with stories left out, and the accounts linked to the login's Pages. Every
// id and number is made up.
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, mediaFormat } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type GraphRecording, replayGraph } from "./replay.ts";

const IG = "17841400000000001";

const ctx = () =>
  testContext({
    config: { accountId: IG },
    credentials: { accessToken: "demo-user-token" },
    http: replayGraph(recordings as GraphRecording[]),
    accountTimeZone: "America/Los_Angeles",
  });

const read = async (stream: string, window: { from: string; to: string }) => {
  const def = connector.streams.find((s) => s.name === stream);
  if (!def) throw new Error(stream);
  const { rows } = await def.read(ctx(), { window, mode: "incremental", state: null });
  return rows as unknown as Record<string, unknown>[];
};

/** The recordings' made-up formula for day index i (0 is 2026-09-01). */
const n = (i: number, base: number, spread: number) => base + ((i * 41) % spread);

describe("Instagram reads", () => {
  it("lists the accounts linked to the login's Pages, each with its Page", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      {
        id: IG,
        name: "@demoshop",
        timeZone: "America/Los_Angeles",
        currency: null,
        parentId: "100000000000001",
      },
    ]);
  });

  it("reads a day's counts, saves and total interactions, and its follows by type", async () => {
    // 2026-11-20 is day 80.
    const [row] = await read("account_daily", { from: "2026-11-20", to: "2026-11-20" });
    expect(row).toMatchObject({
      date: "2026-11-20",
      accountId: IG,
      views: n(80, 2000, 900),
      likes: n(80, 80, 60),
      comments: n(80, 5, 9),
      shares: n(80, 2, 6),
      saves: n(80, 6, 11),
      totalInteractions: n(80, 80, 60) + n(80, 5, 9) + n(80, 2, 6) + n(80, 6, 11) + 3,
      followersGained: n(80, 8, 9),
      followersLost: n(80, 1, 3),
    });
  });

  it("leaves follows null on a day Meta gives no breakdown, and skips days with no data", async () => {
    const [small] = await read("account_daily", { from: "2026-11-10", to: "2026-11-10" });
    expect(small).toMatchObject({ followersGained: null, followersLost: null });
    expect(small?.views).not.toBeNull();
    expect(await read("account_daily", { from: "2026-12-10", to: "2026-12-11" })).toEqual([]);
  });

  it("files media under its Pacific publish day with Meta's permalink, and never keeps a story", async () => {
    const rows = await read("account_daily", { from: "2026-11-20", to: "2026-11-23" });
    const media = Object.fromEntries(rows.map((r) => [r.date, r.media]));
    // 03:15 UTC on the 21st is the evening of the 20th in Los Angeles.
    expect(media["2026-11-20"]).toEqual([
      {
        id: "18000000000000011",
        text: "New colors, same fit.",
        publishedAt: "2026-11-20T18:00:00.000Z",
        format: "carousel",
        permalink: "https://www.instagram.com/p/DemoCarousel1/",
      },
      {
        id: "18000000000000012",
        text: "How we dye it",
        publishedAt: "2026-11-21T03:15:00.000Z",
        format: "reel",
        permalink: "https://www.instagram.com/reel/DemoReel0001/",
      },
    ]);
    expect(media["2026-11-22"]).toEqual([]);
    // Meta leaves the permalink out of media flagged for copyright: none is stored, never built.
    expect(media["2026-11-23"]).toEqual([
      expect.objectContaining({ format: "image", permalink: null }),
    ]);
    expect(mediaFormat({ media_type: "VIDEO", media_product_type: "FEED" })).toBe("video");
    expect(mediaFormat({ media_product_type: "STORY" })).toBeNull();
  });

  it("reads daily reach from Meta's series", async () => {
    expect(await read("reach_day", { from: "2026-11-20", to: "2026-11-21" })).toEqual([
      { date: "2026-11-20", accountId: IG, reach: n(80, 1500, 700) },
      { date: "2026-11-21", accountId: IG, reach: n(81, 1500, 700) },
    ]);
  });

  it("reads reach over each whole week and month ending in the window, dated on its last day", async () => {
    // Sundays the 15th and 22nd end inside; the week ending the 29th doesn't.
    expect(await read("reach_week", { from: "2026-11-12", to: "2026-11-24" })).toEqual([
      { date: "2026-11-15", accountId: IG, reach: 6150 },
      { date: "2026-11-22", accountId: IG, reach: 6220 },
    ]);
    // October ends inside the window, read from the 1st though the window starts later.
    expect(await read("reach_month", { from: "2026-10-20", to: "2026-11-24" })).toEqual([
      { date: "2026-10-31", accountId: IG, reach: 19000 },
    ]);
  });

  it("reads the follower and media counts on the day read", async () => {
    expect(await read("account_snapshot", { from: "2026-12-07", to: "2026-12-07" })).toEqual([
      {
        date: "2026-12-07",
        accountId: IG,
        name: "Demo Shop",
        username: "demoshop",
        followers: 2400,
        mediaCount: 310,
      },
    ]);
  });
});
