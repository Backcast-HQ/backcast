// Reach at TikTok's own period (ADR 0035): one report per period with no day dimension, per
// campaign and for the advertiser, never built from days.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, periodSpans, type ReachRow, toReachRow } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const credentials = {
  accessToken: "demo-access-token",
  appId: "demo-app-id",
  appSecret: "demo-app-secret",
};

async function read(name: string, window: { from: string; to: string }) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(name);
  const seen: URL[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { advertiserId: "7000000000000000001" },
    credentials,
    http: (req: Request) => {
      seen.push(new URL(req.url));
      return http(req);
    },
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as ReachRow[], seen };
}

describe("reach", () => {
  it("cuts a window into whole weeks and months, the current one to date", () => {
    expect(periodSpans({ from: "2026-11-23", to: "2026-12-07" }, "week")).toEqual([
      { from: "2026-11-23", to: "2026-11-29" },
      { from: "2026-11-30", to: "2026-12-06" },
      { from: "2026-12-07", to: "2026-12-07" },
    ]);
    expect(periodSpans({ from: "2026-11-01", to: "2026-12-07" }, "month")).toEqual([
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-07" },
    ]);
    expect(periodSpans({ from: "2026-12-01", to: "2027-01-03" }, "month")).toEqual([
      { from: "2026-12-01", to: "2026-12-31" },
      { from: "2027-01-01", to: "2027-01-03" },
    ]);
  });

  it("asks one report per period and level, with no day dimension", async () => {
    const { rows, seen } = await read("reach_weekly", { from: "2026-11-23", to: "2026-12-07" });
    const reports = seen.filter((u) => u.pathname.endsWith("/report/integrated/get/"));
    expect(reports).toHaveLength(6);
    expect(reports.map((u) => u.searchParams.get("dimensions"))).toEqual([
      '["campaign_id"]',
      '["advertiser_id"]',
      '["campaign_id"]',
      '["advertiser_id"]',
      '["campaign_id"]',
      '["advertiser_id"]',
    ]);
    expect(rows.filter((r) => r.campaignId === "").map((r) => r.date)).toEqual([
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
    ]);
  });

  it("leaves out a period with no reach, and names the advertiser's row by no campaign", () => {
    expect(toReachRow({ dimensions: {}, metrics: {} }, "advertiser", "2026-11-23")).toBeNull();
    expect(
      toReachRow(
        { dimensions: { advertiser_id: "1" }, metrics: { reach: "5", impressions: "9" } },
        "advertiser",
        "2026-11-23",
      ),
    ).toEqual({ date: "2026-11-23", campaignId: "", reach: 5, impressions: 9 });
    expect(() =>
      toReachRow(
        { dimensions: {}, metrics: { reach: "5", impressions: "9" } },
        "campaign",
        "2026-11-23",
      ),
    ).toThrow(/no campaign/);
  });

  it("leaves out an entity with no delivery, and TikTok's dashes, as no data", () => {
    const at = (metrics: object) =>
      toReachRow({ dimensions: { campaign_id: "1" }, metrics }, "campaign", "2026-11-23");
    expect(at({ reach: "0", impressions: "0" })).toBeNull();
    expect(at({ reach: "-", impressions: "40" })).toBeNull();
    expect(at({ reach: null, impressions: "40" })).toBeNull();
    expect(at({ reach: "12" })).toBeNull();
    expect(at({ reach: 12, impressions: 40 })).toEqual({
      date: "2026-11-23",
      campaignId: "1",
      reach: 12,
      impressions: 40,
    });
    expect(() => at({ reach: "1.5", impressions: "4" })).toThrow(/not a count/);
  });
});
