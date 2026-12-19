// The Instagram account's post snapshots (ADR 0052) on the hand-built recordings: posts, carousels
// and reels read once at their real age on a first read, stories never, each with its lifetime
// counters, and a grant without media insights skipping the snapshots instead of failing. Every id
// and number is made up.
import { postAccess } from "@backcast/connector-facebook-pages";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type GraphRecording, replayGraph } from "./replay.ts";

const ACCOUNT = "17841400000000001";
const all = recordings as GraphRecording[];

async function read(today: string, http = replayGraph(all)) {
  const stream = connector.streams.find((s) => s.name === "post_snapshots");
  if (!stream) throw new Error("no post_snapshots stream");
  const ctx = testContext({
    config: { accountId: ACCOUNT },
    credentials: { accessToken: "demo-user-token" },
    http,
    accountTimeZone: "America/Los_Angeles",
  });
  const result = await stream.read(ctx, {
    window: { from: today, to: today },
    mode: "incremental",
    state: null,
  });
  return { rows: result.rows as unknown as Record<string, unknown>[], cursor: result.cursor };
}

describe("Instagram post snapshots", () => {
  it("reads each post once at its real age, never a story, with its lifetime counters", async () => {
    const { rows } = await read("2026-12-07");
    expect(rows.map((r) => [r.postId, r.publishedDate, r.ageDays])).toEqual([
      ["18000000000000011", "2026-11-20", 17],
      ["18000000000000012", "2026-11-20", 17],
      ["18000000000000014", "2026-11-23", 14],
    ]);
    expect(rows[1]).toMatchObject({
      date: "2026-12-07",
      accountId: ACCOUNT,
      views: 8840,
      reach: 6120,
      likes: 402,
      comments: 38,
      shares: 61,
      saves: 75,
      platformEngagements: 576,
      clicks: null,
      videoViews: null,
      post: { format: "reel", text: "How we dye it" },
    });
  });

  it("skips the snapshots when the grant can't read media insights, and says what to grant", async () => {
    const denied = async (req: Request) => {
      if (new URL(req.url).searchParams.has("ids")) {
        return Response.json(
          {
            error: {
              message: "(#10) Application does not have permission for this action",
              type: "OAuthException",
              code: 10,
            },
          },
          { status: 403 },
        );
      }
      return replayGraph(all)(req);
    };
    const { rows, cursor } = await read("2026-12-07", denied);
    expect(rows).toEqual([]);
    expect(postAccess(cursor)).toEqual({
      ok: false,
      grant: ["instagram_basic", "instagram_manage_insights"],
    });
  });
});
