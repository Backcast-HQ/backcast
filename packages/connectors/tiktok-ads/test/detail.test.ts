// Detail below the campaign (ADR 0035): ad groups, ads with their format and landing page from
// ad/get, and conversions by ad.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  type AdActionsRow,
  type AdGroupReportRow,
  type AdReportRow,
  connector,
  landingPage,
  readAds,
  toAdInfo,
  toAdReportRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const window = { from: "2026-11-10", to: "2026-12-07" };

async function read<Row>(name: string) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(`no stream ${name}`);
  const seen: string[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { advertiserId: "7000000000000000001" },
    credentials: { accessToken: "demo-access-token", appId: "demo-app-id", appSecret: "demo" },
    http: (req: Request) => {
      seen.push(req.url);
      return http(req);
    },
    accountTimeZone: "America/Denver",
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as Row[], seen };
}

describe("ad groups and ads", () => {
  it("reads ad groups with their names and video depth", async () => {
    const { rows } = await read<AdGroupReportRow>("ad_group_report_daily");
    expect(rows.map((r) => [r.campaignId, r.adGroupId, r.adGroupName, r.spend])).toEqual([
      ["1800000000000000001", "1810000000000000001", "Demo Ad Group 1", "25.5"],
      // TikTok's "-": a deleted ad group's name it can't resolve.
      ["1800000000000000002", "1810000000000000002", "", "17.67"],
    ]);
    expect(rows[0]).toMatchObject({
      videoPlays: 120,
      videoWatched2s: 60,
      videoViewsP25: 60,
      videoViewsP50: 30,
      videoViewsP100: 12,
      currency: "USD",
    });
  });

  it("reads ads with their format and landing page from one ad/get call", async () => {
    const { rows, seen } = await read<AdReportRow>("ad_report_daily");
    const described = seen.filter((u) => u.includes("/ad/get/"));
    expect(described).toHaveLength(1);
    expect(decodeURIComponent(described[0] ?? "")).toContain('"primary_status":"STATUS_ALL"');
    expect(rows.map((r) => [r.adName, r.adType, r.finalUrl, r.adStatus])).toEqual([
      [
        "Demo Video Ad",
        "SINGLE_VIDEO",
        "https://shop.example.com/products/demo",
        "AD_STATUS_DELIVERY_OK",
      ],
      // Deleted, which secondary_status says; its page is the first of its several.
      [
        "Demo Image Ad",
        "SINGLE_IMAGE",
        "https://shop.example.com/collections/demo",
        "AD_STATUS_DELETE",
      ],
      // Not returned by ad/get, and unnamed: its id names it, with no format or page.
      ["Ad 1820000000000000003", undefined, undefined, undefined],
    ]);
  });

  it("leaves video out where TikTok says it doesn't apply", async () => {
    const { rows } = await read<AdReportRow>("ad_report_daily");
    const image = rows.find((r) => r.adType === "SINGLE_IMAGE");
    expect(image?.videoPlays).toBeUndefined();
    expect(image?.videoViewsP100).toBeUndefined();
    expect(rows.find((r) => r.adType === "SINGLE_VIDEO")?.videoPlays).toBe(120);
  });

  it("leaves out, and logs, a row whose campaign TikTok can't resolve", async () => {
    const stream = connector.streams.find((s) => s.name === "ad_group_report_daily");
    const ctx = testContext({
      config: { advertiserId: "7000000000000000001" },
      credentials: { accessToken: "t", appId: "a", appSecret: "s" },
      http: async (req: Request) => {
        const url = new URL(req.url);
        if (url.pathname.endsWith("/advertiser/info/")) {
          return Response.json({
            code: 0,
            data: { list: [{ advertiser_id: "7000000000000000001", currency: "USD" }] },
          });
        }
        const day = { stat_time_day: "2026-12-07 00:00:00" };
        return Response.json({
          code: 0,
          data: {
            list: [
              { dimensions: { adgroup_id: "1", ...day }, metrics: { campaign_id: "-" } },
              { dimensions: { adgroup_id: "2", ...day }, metrics: { campaign_id: "9" } },
            ],
            page_info: { total_page: 1 },
          },
        });
      },
      accountTimeZone: "UTC",
    });
    const { rows } = (await stream?.read(ctx, {
      window: { from: "2026-12-07", to: "2026-12-07" },
      mode: "incremental",
      state: null,
    })) ?? { rows: [] };
    expect(rows.map((r) => (r as AdGroupReportRow).adGroupId)).toEqual(["2"]);
    expect(ctx.logs.some((l) => JSON.stringify(l).includes('"unfiled":1'))).toBe(true);
  });

  it("asks ad/get for at most 100 ads a call", async () => {
    const calls: string[][] = [];
    const ids = Array.from({ length: 101 }, (_, i) => String(1000 + i));
    const ctx = testContext({
      config: { advertiserId: "7" },
      credentials: { accessToken: "t", appId: "a", appSecret: "s" },
      http: async (req: Request) => {
        const filtering = JSON.parse(new URL(req.url).searchParams.get("filtering") ?? "{}");
        calls.push(filtering.ad_ids);
        return Response.json({ code: 0, data: { list: [] } });
      },
      accountTimeZone: "UTC",
    });
    await readAds(ctx, "7", ids);
    expect(calls.map((c) => c.length)).toEqual([100, 1]);
  });

  it("refuses an ad row whose ids above it aren't ids", () => {
    const record = {
      dimensions: { ad_id: "1", stat_time_day: "2026-12-07 00:00:00" },
      metrics: { campaign_id: "-", adgroup_id: "2", ad_name: "x" },
    };
    expect(() => toAdReportRow(record, "USD", new Map())).toThrow(/campaign_id/);
  });

  it("keeps an ad's landing page without its query string, and only a web page", () => {
    expect(landingPage("https://Shop.Example.com/a?utm_source=tiktok#x")).toBe(
      "https://shop.example.com/a",
    );
    expect(landingPage("tiktok://profile")).toBeUndefined();
    expect(landingPage("not a url")).toBeUndefined();
    expect(toAdInfo({ ad_id: "1", ad_format: "-", landing_page_url: null })).toEqual(["1", {}]);
  });
});

describe("actions by ad", () => {
  it("makes one row per conversion type an ad has, and none for an ad with none", async () => {
    const { rows } = await read<AdActionsRow>("ad_actions_daily");
    expect(rows.map((r) => [r.adId, r.actionType, r.conversions, r.conversionsValue])).toEqual([
      ["1820000000000000001", "complete_payment", "2", "88.4"],
      ["1820000000000000001", "conversion", "5", "0"],
    ]);
    expect(rows[0]).toMatchObject({ adGroupId: "1810000000000000001", currency: "USD" });
  });
});
