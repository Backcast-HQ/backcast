// Snapchat's settings snapshot (ADR 0053): campaigns' status (their daily_budget_micro is a spend
// cap, not a budget), and ad squads' status, daily budget from micro-units and bid strategy, live
// entities only. Ids and values are made up.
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
  toAdSquadSettings,
  toCampaignSettings,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

describe("snapchat settings snapshot", () => {
  it("keeps an ad squad's daily budget and bid strategy, and no campaign spend cap", () => {
    expect(
      toAdSquadSettings(
        {
          id: "s1",
          campaign_id: "c1",
          status: "ACTIVE",
          daily_budget_micro: "25500000",
          bid_strategy: "TARGET_COST",
        },
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "s1",
      campaignId: "c1",
      status: "ACTIVE",
      dailyBudget: "25.5",
      currency: "USD",
      bidStrategy: "TARGET_COST",
    });
    expect(
      toAdSquadSettings(
        { id: "s2", campaign_id: "c1", lifetime_budget_micro: 900000000 },
        "2026-12-07",
        "USD",
      ),
    ).toMatchObject({ dailyBudget: null, currency: null });
    expect(
      toCampaignSettings({ id: "c1", status: "PAUSED", daily_budget_micro: 5 }, "2026-12-07"),
    ).toMatchObject({ status: "PAUSED", dailyBudget: null, bidStrategy: null });
    expect(toAdSquadSettings({ id: "s3" }, "2026-12-07", "USD")).toBeNull();
  });

  it("reads the account's live campaigns and ad squads", async () => {
    const ctx = testContext({
      config: { adAccountId: "00000000-0000-4000-8000-00000000ad01" },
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
    expect(rows.map((r) => [r.level, r.status, r.dailyBudget, r.bidStrategy])).toEqual([
      ["campaign", "ACTIVE", null, null],
      ["campaign", "PAUSED", null, null],
      ["ad_group", "ACTIVE", "25.5", "AUTO_BID"],
      ["ad_group", "PAUSED", null, "LOWEST_COST_WITH_MAX_BID"],
    ]);
  });
});
