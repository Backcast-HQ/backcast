// Reach at Google's own period (ADR 0035): unique users per campaign over each week or month, one
// query per period with no date segment, only for the campaign types Google measures people on.
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  type Config,
  connector,
  type Credentials,
  type ReachRow,
  reachQuery,
  toReachRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const config: Config = { customerId: "1234567890" };
const credentials: Credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
  developerToken: "demo-developer-token",
};

async function read(name: string, window: { from: string; to: string }) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(name);
  const r = replay(recordings as BodyRecording[]);
  const ctx = testContext({
    config,
    credentials,
    http: r.http,
    accountTimeZone: "America/Chicago",
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as ReachRow[], requests: r.requests };
}

describe("reach", () => {
  it("queries each week once, over the whole week, without a date segment", async () => {
    const { rows, requests } = await read("reach_weekly", { from: "2026-11-23", to: "2026-12-07" });
    const queries = requests.map((q) => (JSON.parse(q.body) as { query: string }).query);
    expect(queries).toEqual([
      reachQuery({ from: "2026-11-23", to: "2026-11-29" }),
      reachQuery({ from: "2026-11-30", to: "2026-12-06" }),
      reachQuery({ from: "2026-12-07", to: "2026-12-07" }),
    ]);
    expect(queries.every((q) => !q.startsWith("SELECT segments.date"))).toBe(true);
    // The video campaign has reach; the search campaign, which Google doesn't measure, has no row.
    expect(rows).toEqual([
      { date: "2026-11-23", campaignId: "20000000003", reach: 1800, impressions: 4200 },
      { date: "2026-11-30", campaignId: "20000000003", reach: 1840, impressions: 4300 },
      { date: "2026-12-07", campaignId: "20000000003", reach: 1880, impressions: 4400 },
    ]);
  });

  it("leaves out campaign types without reach, and reach Google left out", () => {
    const row = (type: string, users?: string) => ({
      campaign: { id: "1", advertisingChannelType: type },
      metrics: { impressions: "10", ...(users ? { uniqueUsers: users } : {}) },
    });
    expect(toReachRow(row("SEARCH", "5"), "2026-11-23")).toBeNull();
    expect(toReachRow(row("DISPLAY"), "2026-11-23")).toBeNull();
    expect(toReachRow(row("DEMAND_GEN", "5"), "2026-11-23")).toEqual({
      date: "2026-11-23",
      campaignId: "1",
      reach: 5,
      impressions: 10,
    });
  });
});
