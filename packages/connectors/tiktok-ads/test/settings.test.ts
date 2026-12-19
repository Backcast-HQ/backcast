// TikTok's settings snapshot (ADR 0053): campaigns' and ad groups' status, daily budget (only a daily
// one) and bid type as read today, with budgets kept exact. Values are made up.
import { describe, expect, it } from "vitest";
import { toSettingsRow } from "../src/index.ts";

describe("tiktok settings snapshot", () => {
  it("keeps a daily budget and the ad group's bid type, and no lifetime budget", () => {
    expect(
      toSettingsRow(
        {
          adgroup_id: "1810000000000000001",
          campaign_id: "1800000000000000002",
          operation_status: "ENABLE",
          budget: 40.5,
          budget_mode: "BUDGET_MODE_DAY",
          bid_type: "BID_TYPE_NO_BID",
        },
        "ad_group",
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "1810000000000000001",
      campaignId: "1800000000000000002",
      status: "ENABLE",
      dailyBudget: "40.5",
      currency: "USD",
      bidStrategy: "BID_TYPE_NO_BID",
    });
    const lifetime = toSettingsRow(
      {
        campaign_id: "1",
        operation_status: "ENABLE",
        budget: 900,
        budget_mode: "BUDGET_MODE_TOTAL",
      },
      "campaign",
      "2026-12-07",
      "USD",
    );
    expect(lifetime?.dailyBudget).toBeNull();
    expect(lifetime?.currency).toBeNull();
    expect(
      toSettingsRow(
        {
          campaign_id: "1",
          operation_status: "ENABLE",
          budget: "150.00",
          budget_mode: "BUDGET_MODE_DAY",
        },
        "campaign",
        "2026-12-07",
        "USD",
      )?.dailyBudget,
    ).toBe("150");
    expect(
      toSettingsRow({ operation_status: "ENABLE" }, "campaign", "2026-12-07", "USD"),
    ).toBeNull();
  });
});
