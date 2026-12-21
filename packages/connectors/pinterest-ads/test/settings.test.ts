// Pinterest's settings snapshot (ADR 0053): campaigns' status and, under campaign budget
// optimization only, daily budget; ad groups' status, DAILY budget and bid strategy, budgets from
// micro-units kept exact. Ids and values are made up.
import { runSync } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  type SettingsRow,
  toAdGroupSettings,
  toCampaignSettings,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replayHttp } from "./replay.ts";

describe("pinterest settings snapshot", () => {
  it("keeps a campaign's spend cap as its daily budget only under budget optimization", () => {
    const cbo = { id: "1", status: "ACTIVE", daily_spend_cap: "75500000" };
    expect(
      toCampaignSettings({ ...cbo, is_campaign_budget_optimization: true }, "2026-12-07", "USD"),
    ).toEqual({
      date: "2026-12-07",
      level: "campaign",
      objectId: "1",
      campaignId: "1",
      status: "ACTIVE",
      dailyBudget: "75.5",
      currency: "USD",
      bidStrategy: null,
    });
    expect(
      toCampaignSettings({ ...cbo, is_campaign_budget_optimization: false }, "2026-12-07", "USD")
        ?.dailyBudget,
    ).toBeNull();
  });

  it("keeps an ad group's DAILY budget and bid strategy, and no lifetime budget", () => {
    const group = {
      id: "2",
      campaign_id: "1",
      status: "PAUSED",
      budget_in_micro_currency: 20000000,
      bid_strategy_type: "TARGET_AVG",
    };
    expect(
      toAdGroupSettings({ ...group, budget_type: "DAILY" }, "2026-12-07", "USD"),
    ).toMatchObject({ dailyBudget: "20", currency: "USD", bidStrategy: "TARGET_AVG" });
    expect(
      toAdGroupSettings({ ...group, budget_type: "LIFETIME" }, "2026-12-07", "USD"),
    ).toMatchObject({ dailyBudget: null, currency: null, status: "PAUSED" });
    expect(toAdGroupSettings({ id: "2" }, "2026-12-07", "USD")).toBeNull();
  });

  it("reads the account's campaigns and ad groups", async () => {
    const ctx = testContext({
      config: { adAccountId: "549700000001" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: replayHttp(recordings as BodyRecording[]),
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
      ["campaign", "626700000001", "ACTIVE", "75.5", null],
      ["campaign", "626700000002", "PAUSED", null, null],
      ["ad_group", "2680000000001", "ACTIVE", "20", "AUTOMATIC_BID"],
      ["ad_group", "2680000000002", "ACTIVE", null, "MAX_BID"],
    ]);
  });
});
