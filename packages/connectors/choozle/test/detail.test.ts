// Ad groups (line items) and their conversions (ADR 0035), from the report the campaign streams
// already read, with no request of their own.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  type AdGroupActionsRow,
  type AdGroupReportRow,
  connector,
  toAdGroupReportRows,
  toCampaignReportRows,
  withoutAdGroup,
} from "../src/index.ts";
import { reportRow } from "../src/rows.ts";
import recordings from "./fixtures/recordings.json";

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

  it("leaves out a row with no ad group, keeping it in the campaign totals", () => {
    const rows = [row({}), row({ ad_group_id: null }), row({ ad_group_id: " " })].map((r) =>
      reportRow.parse(r),
    );
    expect(toAdGroupReportRows(rows)).toHaveLength(1);
    expect(withoutAdGroup(rows)).toBe(2);
    expect(toCampaignReportRows(rows)[0]).toMatchObject({ impressions: 300 });
  });

  it("sums a line item Choozle repeats on one day", () => {
    const [only, ...rest] = toAdGroupReportRows([row({}), row({ advertiser_cost: 0.05 })]);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ spend: "1.3", impressions: 200 });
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

  it("shares a read only within one run, and never a failed one", async () => {
    let reports = 0;
    let fail = true;
    const http = recordedHttp(recordings as Recording[]);
    const make = () =>
      testContext({
        config: { accountId: "4821" },
        credentials: { email: "api+demo@example.com", apiKey: "demo-secret-key" },
        http: async (req: Request) => {
          if (req.url.includes("/reports?")) {
            reports += 1;
            if (fail) {
              fail = false;
              return new Response("", { status: 503 });
            }
          }
          return http(req);
        },
        accountTimeZone: "UTC",
      });
    const window = { from: "2026-11-08", to: "2026-12-07" };
    const stream = connector.streams.find((s) => s.name === "ad_group_report_daily");
    const run = (ctx: ReturnType<typeof make>) =>
      stream?.read(ctx, { window, mode: "incremental", state: null });
    const first = make();
    await expect(run(first)).rejects.toThrow();
    await run(first);
    await run(make());
    // The failure, its retry in the same run, and a new run: three reads.
    expect(reports).toBe(3);
  });
});
