// Microsoft Advertising's settings snapshot (ADR 0053): campaigns' status and daily budget (both of
// Microsoft's budget types are daily), and ad groups' status and bidding scheme, with ad groups read
// per campaign and none asked of a Performance Max campaign. Ids and values are made up.
import { runSync } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  budgetAmount,
  connector,
  type Config,
  type Credentials,
  type SettingsRow,
  toAdGroupSettings,
  toCampaignSettings,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type Fixtures, replay } from "./replay.ts";

const config: Config = { accountId: "130000001", customerId: "920000002" };
const credentials: Credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  developerToken: "demo-developer-token",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

describe("microsoft ads settings snapshot", () => {
  it("keeps a daily budget exact, and an ad group's bidding scheme", () => {
    expect(
      toCampaignSettings(
        {
          Id: 140000001,
          Status: "Active",
          BudgetType: "DailyBudgetAccelerated",
          DailyBudget: 45.5,
        },
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "campaign",
      objectId: "140000001",
      campaignId: "140000001",
      status: "Active",
      dailyBudget: "45.5",
      currency: "USD",
      bidStrategy: null,
    });
    expect(
      toAdGroupSettings(
        { Id: "150000002", Status: "Paused", BiddingScheme: { Type: "ManualCpc" } },
        "140000001",
        "2026-12-07",
      ),
    ).toMatchObject({ level: "ad_group", campaignId: "140000001", bidStrategy: "ManualCpc" });
    expect(budgetAmount("150.00")).toBe("150");
    expect(budgetAmount(0)).toBeNull();
    expect(
      toCampaignSettings({ Id: "1", BudgetType: "Unknown", DailyBudget: 9 }, "2026-12-07", "USD")
        ?.dailyBudget,
    ).toBeNull();
    expect(toCampaignSettings({ Status: "Active" }, "2026-12-07", "USD")).toBeNull();
  });

  it("reads every campaign, and the ad groups of each but Performance Max", async () => {
    const r = replay(recordings as Fixtures);
    const ctx = testContext({
      config,
      credentials,
      http: r.http,
      accountTimeZone: "America/Chicago",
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
    expect(rows.map((x) => [x.level, x.objectId, x.status, x.dailyBudget, x.bidStrategy])).toEqual([
      ["campaign", "140000001", "Active", "45.5", null],
      ["ad_group", "150000001", "Active", null, "InheritFromParent"],
      ["ad_group", "150000002", "Paused", null, "ManualCpc"],
      ["campaign", "140000002", "Paused", "20", null],
    ]);
    expect(r.seen.filter((q) => q.url.endsWith("/AdGroups/QueryByCampaignId"))).toHaveLength(1);
  });
});
