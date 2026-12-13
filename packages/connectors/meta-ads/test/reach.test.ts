// Reach at Meta's own period (ADR 0035): weeks and months, per campaign and for the account,
// read per period and never built from days.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, reachParams, type ReachRow, toReachRow } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const credentials = { accessToken: "demo-access-token" };

async function read(name: string, window: { from: string; to: string }) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(name);
  const seen: string[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { adAccountId: "act_1234567890" },
    credentials,
    http: (req: Request) => {
      seen.push(req.url);
      return http(req);
    },
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as ReachRow[], seen };
}

describe("reach", () => {
  it("reads weeks per campaign and for the account, Monday to Sunday", async () => {
    const { rows, seen } = await read("reach_weekly", { from: "2026-11-23", to: "2026-12-07" });
    expect(seen.map((u) => new URL(u).searchParams.get("level"))).toEqual(["campaign", "account"]);
    expect(seen.every((u) => new URL(u).searchParams.get("time_increment") === "7")).toBe(true);
    // The current week (one day in) is reach to date.
    expect(rows.filter((r) => r.campaignId === "").map((r) => [r.date, r.reach])).toEqual([
      ["2026-11-23", 5100],
      ["2026-11-30", 5220],
      ["2026-12-07", 5340],
    ]);
    expect(rows.filter((r) => r.campaignId !== "")).toHaveLength(6);
  });

  it("reads calendar months with Meta's monthly increment", async () => {
    const { rows, seen } = await read("reach_monthly", { from: "2026-10-01", to: "2026-12-07" });
    expect(seen.every((u) => new URL(u).searchParams.get("time_increment") === "monthly")).toBe(
      true,
    );
    expect([...new Set(rows.map((r) => r.date))]).toEqual(["2026-11-01", "2026-12-01"]);
  });

  it("asks without breakdowns or attribution, which reach doesn't take", () => {
    expect(reachParams("account", "week", { from: "2026-11-23", to: "2026-12-06" })).toEqual({
      level: "account",
      fields: "reach,impressions",
      time_increment: "7",
      time_range: '{"since":"2026-11-23","until":"2026-12-06"}',
    });
  });

  it("leaves out a period with no reach, and fails one that isn't a period's start", () => {
    expect(
      toReachRow({ date_start: "2026-11-23", impressions: "5" }, "account", "week"),
    ).toBeNull();
    expect(() =>
      toReachRow({ date_start: "2026-11-24", reach: "1", impressions: "2" }, "account", "week"),
    ).toThrow(/not a period's first day/);
    expect(() =>
      toReachRow({ date_start: "2026-11-02", reach: "1", impressions: "2" }, "account", "month"),
    ).toThrow(/not a period's first day/);
    expect(() =>
      toReachRow({ date_start: "2026-11-23", reach: "1", impressions: "2" }, "campaign", "week"),
    ).toThrow(/no campaign/);
  });
});
