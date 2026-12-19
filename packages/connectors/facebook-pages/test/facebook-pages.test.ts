// The Facebook Page connector's reads, on the hand-built recordings: Pacific days from Meta's
// end_time, organic views less the ad rows, every reaction added up, follows checked against the
// follower total, posts by the day they were published with their format, each reach period, and a
// grant without Page scopes asking for a fresh sign-in. Every id and number is made up.
import { ReauthRequiredError } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, dayEndingAt, dayStart, isoInstant, postFormat } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type GraphRecording, replayGraph } from "./replay.ts";

const PAGE = "100000000000001";
const all = recordings as GraphRecording[];

const ctx = (http = replayGraph(all)) =>
  testContext({
    config: { pageId: PAGE },
    credentials: { accessToken: "demo-user-token" },
    http,
    accountTimeZone: "America/Los_Angeles",
  });

const read = async (
  stream: string,
  window: { from: string; to: string },
  http = replayGraph(all),
) => {
  const def = connector.streams.find((s) => s.name === stream);
  if (!def) throw new Error(stream);
  const { rows } = await def.read(ctx(http), { window, mode: "incremental", state: null });
  return rows as unknown as Record<string, unknown>[];
};

/** The recordings with one day's unfollows changed, so the pair no longer tracks the total. */
function untracked(day: string): GraphRecording[] {
  return all.map((r) => {
    if (r.params?.metric?.startsWith("page_video_views_organic") !== true) return r;
    const body = structuredClone(r.body) as {
      data: { name: string; values: { value: number; end_time: string }[] }[];
    };
    for (const m of body.data) {
      if (m.name !== "page_daily_unfollows_unique") continue;
      for (const v of m.values)
        if (dayEndingAt(v.end_time, "America/Los_Angeles") === day) v.value += 5;
    }
    return { ...r, body };
  });
}

describe("Facebook Page dates", () => {
  it("dates a value on the Pacific day its end_time closes, either side of DST", () => {
    expect(dayEndingAt("2026-03-03T08:00:00+0000", "America/Los_Angeles")).toBe("2026-03-02");
    expect(dayEndingAt("2026-07-02T07:00:00+0000", "America/Los_Angeles")).toBe("2026-07-01");
    expect(isoInstant("2026-11-21T02:30:00+0000")).toBe("2026-11-21T02:30:00.000Z");
    // Midnight Pacific as unix seconds, in standard and daylight time.
    expect(dayStart("2026-11-20", "America/Los_Angeles")).toBe(
      Date.parse("2026-11-20T08:00:00Z") / 1000,
    );
    expect(dayStart("2026-07-01", "America/Los_Angeles")).toBe(
      Date.parse("2026-07-01T07:00:00Z") / 1000,
    );
  });
});

describe("Facebook Page reads", () => {
  it("lists the Pages the login reaches, in Pacific time", async () => {
    const accounts = await connector.listAccounts?.(ctx());
    expect(accounts).toEqual([
      { id: PAGE, name: "Demo Page", timeZone: "America/Los_Angeles", currency: null },
      {
        id: "100000000000002",
        name: "Demo Outlet Page",
        timeZone: "America/Los_Angeles",
        currency: null,
      },
    ]);
  });

  it("reads a Page's days: organic views, every reaction, its own engagements", async () => {
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-21" });
    expect(rows.map((r) => r.date)).toEqual(["2026-11-20", "2026-11-21"]);
    const [first] = rows;
    // From the recordings' made-up formula for day index 80 (2026-11-20).
    expect(first).toMatchObject({
      accountId: PAGE,
      views: 900 + ((80 * 37) % 400),
      videoViews: 40 + ((80 * 37) % 60),
      reactions: 20 + ((80 * 37) % 30) + 3 + ((80 * 37) % 7) + 1,
      postEngagements: 60 + ((80 * 37) % 80),
      followersGained: 4 + ((80 * 37) % 9),
      followersLost: 1 + ((80 * 37) % 4),
      followersNetChange: null,
    });
  });

  it("files each post under its Pacific publish day, with its format and short text", async () => {
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-25" });
    const posts = Object.fromEntries(rows.map((r) => [r.date, r.posts]));
    // 02:30 UTC on the 21st is the evening of the 20th in Los Angeles; a reel's link says reel.
    expect(posts["2026-11-20"]).toEqual([
      {
        id: `${PAGE}_200000000000011`,
        text: "Spring drop is live. Shop the new colors.",
        publishedAt: "2026-11-20T17:05:00.000Z",
        format: "image",
      },
      {
        id: `${PAGE}_200000000000012`,
        text: "Behind the scenes",
        publishedAt: "2026-11-21T02:30:00.000Z",
        format: "reel",
      },
    ]);
    expect(posts["2026-11-21"]).toEqual([]);
    expect(posts["2026-11-24"]).toEqual([
      expect.objectContaining({ format: "status", text: "Closed for the holiday on Thursday." }),
    ]);
    expect(posts["2026-11-25"]).toEqual([
      expect.objectContaining({ format: "carousel", text: null }),
    ]);
    expect(postFormat({ media_type: "link", type: "share" })).toBe("link");
    expect(postFormat({ type: "video_autoplay" })).toBe("video");
  });

  it("stores only the change in the total when follows and unfollows don't track it", async () => {
    const http = replayGraph(untracked("2026-11-21"));
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-22" }, http);
    for (const r of rows) {
      expect(r.followersGained).toBeNull();
      expect(r.followersLost).toBeNull();
    }
    // The 20th's change, its follows less its unfollows in the recordings.
    expect(rows[0]?.followersNetChange).toBe(4 + ((80 * 37) % 9) - (1 + ((80 * 37) % 4)));
  });

  it("leaves views out when Meta didn't break them down, rather than count ads in", async () => {
    const plain = all.map((r) => {
      if (r.params?.metric !== "page_media_view") return r;
      const body = structuredClone(r.body) as { data: { values: { value: unknown }[] }[] };
      for (const v of body.data[0]?.values ?? []) v.value = 1000;
      return { ...r, body };
    });
    const [row] = await read(
      "page_daily",
      { from: "2026-11-20", to: "2026-11-20" },
      replayGraph(plain),
    );
    expect(row?.views).toBeNull();
  });

  it("reads the follower total for every day, with the Page's name", async () => {
    const rows = await read("page_followers", { from: "2026-11-20", to: "2026-11-21" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ accountId: PAGE, name: "Demo Page" });
    expect(Number(rows[1]?.followers) - Number(rows[0]?.followers)).toBe(
      4 + ((81 * 37) % 9) - (1 + ((81 * 37) % 4)),
    );
  });

  it("reads reach for each of Meta's periods, every day", async () => {
    for (const [stream, base] of [
      ["reach_day", 600],
      ["reach_week", 2800],
      ["reach_days_28", 9000],
    ] as const) {
      const rows = await read(stream, { from: "2026-11-20", to: "2026-11-21" });
      expect(rows, stream).toEqual([
        { date: "2026-11-20", accountId: PAGE, reach: base + ((80 * 37) % 300) },
        { date: "2026-11-21", accountId: PAGE, reach: base + ((81 * 37) % 300) },
      ]);
    }
  });

  it("asks for a fresh sign-in when the grant lacks a Page permission", async () => {
    const refused: GraphRecording[] = [
      {
        path: PAGE,
        params: { fields: "access_token" },
        status: 403,
        body: {
          error: {
            message: "(#10) This endpoint requires the 'pages_read_engagement' permission.",
            type: "OAuthException",
            code: 10,
          },
        },
      },
    ];
    await expect(
      read("reach_day", { from: "2026-11-20", to: "2026-11-20" }, replayGraph(refused)),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
  });
});
