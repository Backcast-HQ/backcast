// Amazon's settings snapshot (ADR 0053): Sponsored Products campaigns' state and DAILY budget, kept
// exact from Amazon's bare numbers, and ad groups' state, enabled and paused ones, page by page.
// Ids and values are made up.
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
import { type BodyRecording, replay } from "./replay.ts";

const config: Config = { profileId: "1000000000000001" };
const credentials: Credentials = {
  clientId: "amzn1.application-oa2-client.demo",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
  region: "NA",
};

describe("amazon ads settings snapshot", () => {
  it("keeps a DAILY budget exact, and an ad group's state only", () => {
    expect(
      toCampaignSettings(
        { campaignId: "2", state: "ENABLED", budget: { budget: "50.00", budgetType: "DAILY" } },
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "campaign",
      objectId: "2",
      campaignId: "2",
      status: "ENABLED",
      dailyBudget: "50",
      currency: "USD",
      bidStrategy: null,
    });
    expect(
      toCampaignSettings(
        { campaignId: "2", state: "ENABLED", budget: { budget: "50", budgetType: "OTHER" } },
        "2026-12-07",
        "USD",
      )?.dailyBudget,
    ).toBeNull();
    expect(
      toAdGroupSettings({ adGroupId: "3", campaignId: "2", state: "PAUSED" }, "2026-12-07"),
    ).toMatchObject({ level: "ad_group", status: "PAUSED", dailyBudget: null, bidStrategy: null });
    expect(budgetAmount("0.00")).toBeNull();
    expect(toAdGroupSettings({ adGroupId: "3" }, "2026-12-07")).toBeNull();
  });

  it("reads enabled and paused campaigns, every page, and their ad groups", async () => {
    const r = replay(recordings as BodyRecording[]);
    const ctx = testContext({
      config,
      credentials,
      http: r.http,
      accountTimeZone: "America/Los_Angeles",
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
    expect(rows.map((x) => [x.level, x.objectId, x.status, x.dailyBudget])).toEqual([
      ["campaign", "200000000000000001", "ENABLED", "50"],
      ["campaign", "200000000000000002", "PAUSED", "12.5"],
      ["ad_group", "300000000000000001", "ENABLED", null],
    ]);
    const list = r.requests.find((q) => q.url.endsWith("/sp/campaigns/list"));
    expect(list?.headers.get("Accept")).toBe("application/vnd.spCampaign.v3+json");
    expect(list?.headers.get("Amazon-Advertising-API-Scope")).toBe("1000000000000001");
  });
});
