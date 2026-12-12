// Ad groups (line items) and their conversions (ADR 0035), from the report the campaign streams
// already read, with no request of their own.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type AdGroupActionsRow,
  type AdGroupReportRow,
  connector,
  forgetReports,
  toAdGroupReportRows,
  toCampaignReportRows,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

beforeEach(() => forgetReports());

const row = (over: Record<string, unknown>) => ({
  date: "2026-12-01",
  campaign_id: "9001",
  campaign_name: "Demo Display",
  ad_group_id: "90011",
  ad_group_name: "Demo Line Item",
  advertiser_cost: 1.25,
  impressions_won: 100,
  clicks: 2,
  ...over,
});

describe("ad groups", () => {
  it("keeps each line item's day, and sums back to the campaign's exactly", () => {
    const rows = [
      row({}),
      row({ ad_group_id: "90012", ad_group_name: null, advertiser_cost: 0.1, impressions_won: 7 }),
    ];
    const groups = toAdGroupReportRows(rows);
    expect(groups.map((g) => [g.adGroupId, g.adGroupName, g.spend, g.impressions])).toEqual([
      ["90011", "Demo Line Item", "1.25", 100],
      ["90012", "", "0.1", 7],
    ]);
    expect(toCampaignReportRows(rows)[0]).toMatchObject({ spend: "1.35", impressions: 107 });
  });

  it("refuses a report row with no ad group rather than file it under none", () => {
    expect(() => toAdGroupReportRows([row({ ad_group_id: undefined })])).toThrow(/no ad group/);
  });

  it("shares one report read across every stream of a sync", async () => {
    const seen: string[] = [];
    const http = recordedHttp(recordings as Recording[]);
    const ctx = testContext({
      config: { accountId: "4821" },
      credentials: { email: "api+demo@example.com", apiKey: "demo-secret-key" },
      http: (req: Request) => {
        seen.push(req.url);
        return http(req);
      },
      accountTimeZone: "UTC",
    });
    const window = { from: "2026-11-08", to: "2026-12-07" };
    const read = async <Row>(name: string) => {
      const stream = connector.streams.find((s) => s.name === name);
      if (!stream) throw new Error(name);
      return (await stream.read(ctx, { window, mode: "incremental", state: null }))
        .rows as unknown as Row[];
    };
    const groups = await read<AdGroupReportRow>("ad_group_report_daily");
    const actions = await read<AdGroupActionsRow>("ad_group_actions_daily");
    await read("campaign_report_daily");
    expect(seen.filter((u) => u.includes("/reports?"))).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      campaignId: "9001",
      adGroupId: "90011",
      adGroupName: "Demo Retargeting 300x250",
      spend: "12.5",
      currency: "USD",
    });
    expect(actions.filter((a) => a.adGroupId === "90011" && a.date === "2026-11-08")).toEqual([
      expect.objectContaining({ actionType: "pixel_1_post_click", conversionsValue: "40" }),
      expect.objectContaining({ actionType: "pixel_2_post_view", conversions: "2" }),
    ]);
  });
});
