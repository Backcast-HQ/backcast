// Reddit's settings snapshot (ADR 0053): campaigns' and ad groups' configured status and daily
// budget (only a DAILY_SPEND goal, from micro-units), and ad groups' bid strategy. Ids and values
// are made up.
import { runSync } from "@backcast/connectors-sdk";
import {
  MemoryDestination,
  type Recording,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  type SettingsRow,
  toAdGroupSettings,
  toCampaignSettings,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

describe("reddit settings snapshot", () => {
  it("keeps a DAILY_SPEND goal as the daily budget, and an ad group's bid strategy", () => {
    expect(
      toAdGroupSettings(
        {
          id: "g1",
          campaign_id: "c1",
          configured_status: "ACTIVE",
          goal_type: "DAILY_SPEND",
          goal_value: "35250000",
          bid_strategy: "TARGET_CPX",
        },
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "g1",
      campaignId: "c1",
      status: "ACTIVE",
      dailyBudget: "35.25",
      currency: "USD",
      bidStrategy: "TARGET_CPX",
    });
    expect(
      toCampaignSettings(
        { id: "c1", configured_status: "ACTIVE", goal_type: "LIFETIME_SPEND", goal_value: 9 },
        "2026-12-07",
        "USD",
      ),
    ).toMatchObject({ dailyBudget: null, currency: null, bidStrategy: null });
    expect(toAdGroupSettings({ id: "g2" }, "2026-12-07", "USD")).toBeNull();
  });

  it("reads the account's campaigns and ad groups", async () => {
    const ctx = testContext({
      config: { adAccountId: "a2_demo0001" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: recordedHttp(recordings as Recording[]),
      accountTimeZone: "America/Denver",
    });
    const dest = new MemoryDestination();
    const result = await runSync(connector, "settings_snapshot", ctx, dest, {
      today: "2026-12-07",
      mode: "incremental",
      state: null,
      now: () => "2026-12-07T12:00:00.000Z",
      sleep: async () => {},
    });
    expect(result.error).toBeUndefined();
    const rows = dest.rows(ctx.connectionId, "settings_snapshot") as unknown as SettingsRow[];
    expect(rows.map((r) => [r.level, r.objectId, r.status, r.dailyBudget, r.bidStrategy])).toEqual([
      ["campaign", "c_demo0001", "ACTIVE", "120", null],
      ["campaign", "c_demo0002", "PAUSED", null, null],
      ["ad_group", "g_demo0001", "ACTIVE", null, "MAXIMIZE_VOLUME"],
      ["ad_group", "g_demo0002", "PAUSED", "35.25", "MANUAL_BIDDING"],
    ]);
  });
});
