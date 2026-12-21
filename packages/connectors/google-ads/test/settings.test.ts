// Google's settings snapshot (ADR 0053), the fallback for a refused change log: campaigns' status,
// daily budget (only a DAILY one, from micros), and ad groups' status, with no bid type: Google's
// ad groups have none of their own.
// Values are made up.
import { describe, expect, it } from "vitest";
import { toSettingsRow } from "../src/index.ts";

const campaign = (over: Record<string, unknown> = {}, budget: Record<string, unknown> = {}) => ({
  customer: { currencyCode: "USD" },
  campaign: { id: "20000000001", status: "ENABLED", ...over },
  campaignBudget: { amountMicros: "80500000", period: "DAILY", ...budget },
});

describe("google ads settings snapshot", () => {
  it("keeps a campaign's daily budget exact from micros and its status, and no bid type", () => {
    expect(toSettingsRow(campaign(), "campaign", "2026-12-07")).toEqual({
      date: "2026-12-07",
      level: "campaign",
      objectId: "20000000001",
      campaignId: "20000000001",
      status: "ENABLED",
      dailyBudget: "80.5",
      currency: "USD",
      bidStrategy: null,
    });
  });

  it("keeps no budget that isn't a daily one, or has no currency", () => {
    const custom = toSettingsRow(
      campaign({}, { period: "CUSTOM_PERIOD", amountMicros: undefined }),
      "campaign",
      "2026-12-07",
    );
    expect(custom).toMatchObject({ dailyBudget: null, currency: null, status: "ENABLED" });
    expect(
      toSettingsRow(campaign({}, { amountMicros: "0" }), "campaign", "2026-12-07")?.dailyBudget,
    ).toBeNull();
    expect(
      toSettingsRow({ ...campaign(), customer: {} }, "campaign", "2026-12-07")?.dailyBudget,
    ).toBeNull();
  });

  it("keeps an ad group's status only: its budget and bidding are its campaign's", () => {
    expect(
      toSettingsRow(
        {
          campaign: { id: "20000000001" },
          adGroup: { id: "40000000001", status: "PAUSED" },
        },
        "ad_group",
        "2026-12-07",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "40000000001",
      campaignId: "20000000001",
      status: "PAUSED",
      dailyBudget: null,
      currency: null,
      bidStrategy: null,
    });
    expect(toSettingsRow({ adGroup: { id: "1" } }, "ad_group", "2026-12-07")).toBeNull();
  });
});
