// Reach at LinkedIn's own period (ADR 0035): approximateMemberReach over each week or month with
// timeGranularity=ALL, per campaign and for the account, in UTC; a period LinkedIn rounds out to a
// month is left out rather than stored as the week's.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, type ReachRow, toReachRow } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

async function read(name: string, window: { from: string; to: string }) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(name);
  const seen: string[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { adAccountId: "512345678" },
    credentials,
    http: (req: Request) => {
      seen.push(req.url);
      return http(req);
    },
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as ReachRow[], seen };
}

const range = (from: number[], to: number[]) => ({
  start: { year: from[0], month: from[1], day: from[2] },
  end: { year: to[0], month: to[1], day: to[2] },
});

describe("reach", () => {
  it("reads each week over the whole week, per campaign and for the account", async () => {
    const { rows, seen } = await read("reach_weekly", { from: "2026-11-23", to: "2026-12-07" });
    const reach = seen.filter((u) => u.includes("timeGranularity=ALL"));
    expect(reach).toHaveLength(6);
    expect(reach.filter((u) => u.includes("pivot=ACCOUNT"))).toHaveLength(3);
    expect(
      reach.every((u) =>
        u.includes("fields=dateRange,pivotValues,approximateMemberReach,impressions"),
      ),
    ).toBe(true);
    expect(rows.filter((r) => r.campaignId === "").map((r) => [r.date, r.reach])).toEqual([
      ["2026-11-23", 2623],
      ["2026-11-30", 2630],
      ["2026-12-07", 2607],
    ]);
    expect(rows.filter((r) => r.campaignId === "600000002")).toHaveLength(3);
  });

  it("backfills weeks only as far as LinkedIn keeps daily data", () => {
    const week = connector.streams.find((s) => s.name === "reach_weekly");
    const month = connector.streams.find((s) => s.name === "reach_monthly");
    expect(week?.backfillDays).toBe(182);
    expect(month?.backfillDays).toBeGreaterThan(182);
  });

  it("leaves out a week LinkedIn rounded out to its month", () => {
    const span = { from: "2026-03-02", to: "2026-03-08" };
    const element = (dateRange: object) => ({
      pivotValues: ["urn:li:sponsoredAccount:1"],
      dateRange,
      approximateMemberReach: 900.4,
      impressions: 2000,
    });
    expect(toReachRow(element(range([2026, 3, 1], [2026, 3, 31])), "account", span)).toBeNull();
    expect(toReachRow(element(range([2026, 3, 2], [2026, 3, 8])), "account", span)).toEqual({
      date: "2026-03-02",
      campaignId: "",
      reach: 900,
      impressions: 2000,
    });
  });

  it("leaves out an element with no reach, and fails a campaign element with no campaign", () => {
    const span = { from: "2026-03-01", to: "2026-03-31" };
    expect(toReachRow({ pivotValues: ["urn:li:sponsoredAccount:1"] }, "account", span)).toBeNull();
    expect(() =>
      toReachRow(
        { pivotValues: ["urn:li:sponsoredAccount:1"], approximateMemberReach: 1 },
        "campaign",
        span,
      ),
    ).toThrow(/no campaign/);
  });
});
