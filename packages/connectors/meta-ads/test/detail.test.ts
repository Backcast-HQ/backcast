// Detail below the campaign (ADR 0035): ad sets, ads and creatives, devices, actions by ad and by
// device, and the video counts.
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetUsage } from "../src/client.ts";
import { forgetAsyncReports } from "../src/insights.ts";
import {
  addDecimal,
  connector,
  deviceOf,
  toCreative,
  toDeviceRows,
  type AdActionsRow,
  type AdRow,
  type AdSetRow,
  type CampaignRow,
  type DeviceActionsRow,
  type DeviceRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const window = { from: "2026-11-10", to: "2026-12-07" };

beforeEach(() => {
  forgetUsage();
  forgetAsyncReports();
});

async function read<Row>(name: string) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(`no stream ${name}`);
  const seen: string[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { adAccountId: "act_1234567890" },
    credentials: { accessToken: "demo-access-token" },
    http: (req: Request) => {
      seen.push(req.url);
      return http(req);
    },
    accountTimeZone: "America/Denver",
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as Row[], seen };
}

describe("video counts", () => {
  it("reads 3-second plays, 2-second plays, ThruPlays and quartiles on the campaign rows", async () => {
    const { rows } = await read<CampaignRow>("campaign_insights_daily");
    const video = rows.find((r) => r.campaignId === "23800000000000002" && r.date === "2026-12-05");
    expect(video).toMatchObject({
      videoViews: 820,
      videoViews2s: 640,
      videoThruplays: 210,
      videoP25: 500,
      videoP100: 150,
    });
    // An ad with no video: its plays aren't reported, rather than 0.
    const image = rows.find((r) => r.campaignId === "23800000000000001");
    expect(image?.videoViews).toBeUndefined();
    expect(image?.videoP25).toBeUndefined();
  });
});

describe("ad sets and ads", () => {
  it("reads ad sets with their names", async () => {
    const { rows } = await read<AdSetRow>("ad_set_insights_daily");
    expect(rows.map((r) => [r.adSetId, r.adSetName, r.spend])).toEqual([
      ["23810000000000001", "Demo Ad Set 1", "50.42"],
      ["23810000000000002", "Demo Ad Set 2", "37"],
      ["23810000000000003", "Demo Video Ad Set", "20.5"],
    ]);
    expect(rows[2]).toMatchObject({ videoViews: 820, videoThruplays: 210 });
  });

  it("reads ads with their format and landing page from one creatives call", async () => {
    const { rows, seen } = await read<AdRow>("ad_insights_daily");
    expect(seen.filter((u) => u.includes("?ids="))).toHaveLength(1);
    expect(rows.map((r) => [r.adName, r.adType, r.finalUrl, r.adStatus])).toEqual([
      ["Demo Carousel Ad", "CAROUSEL", "https://shop.example.com/collections/demo", "ACTIVE"],
      ["Demo Image Ad", "IMAGE", "https://shop.example.com/products/demo-widget", "PAUSED"],
      // No name: its id. A video's link is its call to action's, without the fragment.
      ["Ad 23820000000000003", "VIDEO", "https://shop.example.com/", "ACTIVE"],
    ]);
  });

  it("reads each creative's format as Ads Manager shows it", () => {
    const type = (creative: object) => toCreative({ id: "1", creative })?.adType;
    expect(type({ asset_feed_spec: { link_urls: [] } })).toBe("DYNAMIC");
    expect(type({ object_story_spec: { template_data: {} } })).toBe("DYNAMIC");
    expect(type({ object_story_spec: { link_data: { collection_thumbnails: [{}] } } })).toBe(
      "COLLECTION",
    );
    expect(type({ object_story_spec: { photo_data: {} } })).toBe("IMAGE");
    expect(type({})).toBe("OTHER");
    // An asset feed that names one format is that format; a promoted post is an image.
    expect(type({ asset_feed_spec: { ad_formats: ["SINGLE_VIDEO"] } })).toBe("VIDEO");
    expect(type({ asset_feed_spec: { ad_formats: ["SINGLE_IMAGE", "CAROUSEL"] } })).toBe("DYNAMIC");
    expect(type({ object_type: "SHARE", object_url: "https://shop.example.com/p?x=1" })).toBe(
      "IMAGE",
    );
    expect(
      toCreative({
        id: "1",
        creative: { object_type: "SHARE", object_url: "https://shop.example.com/p?x=1" },
      })?.finalUrl,
    ).toBe("https://shop.example.com/p");
    // A creative in a shape this doesn't know gives nothing, rather than failing the read.
    expect(
      toCreative({
        id: "1",
        creative: { object_story_spec: { link_data: { child_attachments: "x" } } },
      }),
    ).toBeUndefined();
    expect(
      toCreative({
        id: "1",
        creative: {
          asset_feed_spec: { link_urls: [{ website_url: "https://shop.example.com/x?y=1" }] },
        },
      })?.finalUrl,
    ).toBe("https://shop.example.com/x");
  });
});

describe("devices", () => {
  it("sums Meta's phones into MOBILE, exactly", async () => {
    const { rows } = await read<DeviceRow>("device_insights_daily");
    expect(rows.map((r) => [r.campaignId, r.device, r.impressions, r.spend])).toEqual([
      ["23800000000000001", "MOBILE", 3500, "50.3"],
      ["23800000000000001", "DESKTOP", 1500, "35.12"],
      ["23800000000000001", "TABLET", 120, "2"],
      ["23800000000000002", "MOBILE", 2000, "20.5"],
    ]);
    expect(rows[3]?.videoViews).toBe(820);
  });

  it("maps Meta's devices into Google's names", () => {
    expect(["iphone", "android_smartphone", "ipod"].map(deviceOf)).toEqual([
      "MOBILE",
      "MOBILE",
      "MOBILE",
    ]);
    expect(["iPad", "android_tablet", "Desktop", "unknown"].map(deviceOf)).toEqual([
      "TABLET",
      "TABLET",
      "DESKTOP",
      "OTHER",
    ]);
  });

  it("adds decimals exactly, negative ones too", () => {
    expect(addDecimal("30.1", "20.2")).toBe("50.3");
    expect(addDecimal("0.2", "-0.5")).toBe("-0.3");
    expect(addDecimal("-1", "1")).toBe("0");
  });

  it("refuses a device row that isn't one day", () => {
    expect(() =>
      toDeviceRows([
        {
          campaign_id: "1",
          account_currency: "USD",
          date_start: "2026-12-05",
          date_stop: "2026-12-06",
        },
      ]),
    ).toThrow(/not one day/);
  });
});

describe("actions by ad and by device", () => {
  it("keeps every action type per ad", async () => {
    const { rows } = await read<AdActionsRow>("ad_actions_daily");
    expect(rows.map((r) => [r.adId, r.actionType, r.conversions, r.conversionsValue])).toEqual([
      ["23820000000000001", "omni_purchase", "3", "240.5"],
      ["23820000000000001", "link_click", "80", "0"],
      ["23820000000000002", "omni_purchase", "2", "99.9"],
    ]);
  });

  it("sums each action across Meta's phones", async () => {
    const { rows } = await read<DeviceActionsRow>("device_actions_daily");
    expect(rows.map((r) => [r.device, r.actionType, r.conversions, r.conversionsValue])).toEqual([
      ["MOBILE", "omni_purchase", "3", "240.4"],
      ["DESKTOP", "omni_purchase", "2", "100"],
    ]);
  });
});

describe("lookups that go wrong", () => {
  const insightsRow = (adId: string) => ({
    account_currency: "USD",
    date_start: "2026-12-05",
    date_stop: "2026-12-05",
    campaign_id: "1",
    adset_id: "2",
    ad_id: adId,
    ad_name: `Ad ${adId}`,
  });
  const failure = (code: number) =>
    new Response(JSON.stringify({ error: { message: "x", type: "OAuthException", code } }), {
      status: 400,
    });

  function run(http: (req: Request) => Promise<Response>, name = "ad_insights_daily") {
    const stream = connector.streams.find((s) => s.name === name);
    if (!stream) throw new Error(name);
    const ctx = testContext({
      config: { adAccountId: "act_1" },
      credentials: { accessToken: "demo-access-token" },
      http,
      accountTimeZone: "America/Denver",
    });
    return stream.read(ctx, { window, mode: "incremental", state: null });
  }

  it("skips only the ad Meta won't look up, splitting the batch to find it", async () => {
    const lookups: string[][] = [];
    const { rows } = await run(async (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/insights")) {
        return Response.json({ data: ["1", "2", "3"].map(insightsRow) });
      }
      const ids = (url.searchParams.get("ids") ?? "").split(",");
      lookups.push(ids);
      if (ids.includes("2")) return failure(803);
      return Response.json(
        Object.fromEntries(ids.map((id) => [id, { id, creative: { object_type: "VIDEO" } }])),
      );
    });
    expect(lookups).toEqual([["1", "2", "3"], ["1", "2"], ["1"], ["2"], ["3"]]);
    expect((rows as AdRow[]).map((r) => r.adType)).toEqual(["VIDEO", undefined, "VIDEO"]);
  });

  it("never lets an access error on the lookup fail the read", async () => {
    const { rows } = await run(async (req) =>
      new URL(req.url).pathname.endsWith("/insights")
        ? Response.json({ data: [insightsRow("1")] })
        : failure(200),
    );
    expect(rows).toHaveLength(1);
  });

  it("confirms an empty device breakdown with an async report before trusting it", async () => {
    const calls: string[] = [];
    const { rows } = await run(async (req) => {
      const url = new URL(req.url);
      calls.push(`${req.method} ${url.pathname}`);
      if (url.pathname.endsWith("/act_1/insights")) {
        return req.method === "POST"
          ? Response.json({ report_run_id: "6000000000009" })
          : Response.json({ data: [] });
      }
      if (url.pathname.endsWith("/6000000000009")) {
        return Response.json({ id: "6000000000009", async_status: "Job Completed" });
      }
      return Response.json({
        data: [
          {
            account_currency: "USD",
            date_start: "2026-12-05",
            date_stop: "2026-12-05",
            campaign_id: "1",
            impression_device: "iphone",
            impressions: "5",
            clicks: "1",
            spend: "1.5",
          },
        ],
      });
    }, "device_insights_daily");
    expect(calls).toContain("POST /v26.0/act_1/insights");
    expect((rows as DeviceRow[]).map((r) => [r.device, r.spend])).toEqual([["MOBILE", "1.5"]]);
  });
});
