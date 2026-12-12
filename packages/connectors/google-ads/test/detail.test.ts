// Detail below the campaign (ADR 0035): ad and asset groups, ads and devices, and the campaign
// counts the totals now carry.
import { runSync } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetLoginCustomerIds } from "../src/client.ts";
import {
  addDecimal,
  connector,
  landingPage,
  toAdRow,
  toCampaignRow,
  toDeviceRows,
  typeWords,
  type AdGroupRow,
  type AdRow,
  type CampaignRow,
  type DeviceRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const window = { from: "2026-11-08", to: "2026-12-07" };
const req = { window, mode: "incremental" as const, state: null };

function context() {
  return testContext({
    config: { customerId: "1234567890" },
    credentials,
    http: replay(recordings as BodyRecording[]).http,
    accountTimeZone: "America/Chicago",
  });
}

async function read<Row>(name: string): Promise<Row[]> {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(`no stream ${name}`);
  return (await stream.read(context(), req)).rows as unknown as Row[];
}

beforeEach(() => forgetLoginCustomerIds());

describe("campaign counts", () => {
  it("reads all, view-through and cart data conversions, engagements and video", async () => {
    const rows = await read<CampaignRow>("campaign_performance_daily");
    expect(
      rows.find((r) => r.campaignId === "20000000001" && r.date === "2026-12-05"),
    ).toMatchObject({
      allConversions: "5.5",
      allConversionsValue: "340.5",
      viewThroughConversions: 2,
      cartRevenueMicros: "300000000",
      // A Search campaign: Google answers 0 for video, and the mapping won't keep it.
      videoViews: 0,
      engagements: 0,
    });
    expect(rows.find((r) => r.campaignId === "20000000004")).toMatchObject({
      channelType: "VIDEO",
      engagements: 31,
      videoViews: 900,
      videoP25Rate: "0.6",
      videoP100Rate: "0.2134",
    });
  });

  it("holds a quartile rate past a bound to it, rather than failing the campaign read", () => {
    const row = toCampaignRow({
      campaign: { id: "1", name: "x" },
      metrics: { videoQuartileP25Rate: 1.0000001, videoQuartileP50Rate: -0.0001 },
      customer: { currencyCode: "USD" },
      segments: { date: "2026-12-05" },
    });
    expect(row).toMatchObject({ videoP25Rate: "1", videoP50Rate: "0" });
  });

  it("keeps cart data revenue below zero on a day retractions outweigh", () => {
    const row = toCampaignRow({
      campaign: { id: "1", name: "x" },
      metrics: { revenueMicros: "-0012500000" },
      customer: { currencyCode: "USD" },
      segments: { date: "2026-12-05" },
    });
    expect(row.cartRevenueMicros).toBe("-12500000");
  });
});

describe("ad groups", () => {
  it("reads ad groups and Performance Max asset groups into one stream", async () => {
    const rows = await read<AdGroupRow>("ad_group_daily");
    expect(rows.map((r) => [r.adGroupId, r.adGroupType])).toEqual([
      ["40000000001", "SEARCH_STANDARD"],
      ["40000000002", "SEARCH_STANDARD"],
      ["40000000004", "VIDEO_RESPONSIVE"],
      ["50000000001", "ASSET_GROUP"],
    ]);
    const asset = rows.find((r) => r.adGroupType === "ASSET_GROUP");
    expect(asset).toMatchObject({ campaignId: "20000000002", adGroupName: "Demo Asset Group" });
    // Google reports no video on asset groups: left out, not 0.
    expect(asset?.videoViews).toBeUndefined();
    expect(rows.find((r) => r.adGroupId === "40000000002")?.adGroupStatus).toBe("PAUSED");
  });
});

describe("ads", () => {
  it("names an ad by its headline, keeps its type, and strips its landing page", async () => {
    const rows = await read<AdRow>("ad_daily");
    expect(rows[0]).toMatchObject({
      adId: "60000000001",
      adGroupId: "40000000001",
      adName: "Demo Headline One",
      adType: "RESPONSIVE_SEARCH_AD",
      finalUrl: "https://shop.example.com/collections/demo",
    });
    expect(rows[1]).toMatchObject({ adName: "Demo Video Ad", videoViews: 900 });
    // No name, no headline: its type and id, never blank. No final URL: none.
    expect(rows[2]).toMatchObject({ adName: "Image ad 60000000003", adStatus: "PAUSED" });
    expect(rows[2]?.finalUrl).toBeUndefined();
  });

  it("keeps a landing page without its query string, fragment or credentials", () => {
    expect(landingPage("https://Shop.Example.com/a/b?email=x%40y.example#f")).toBe(
      "https://shop.example.com/a/b",
    );
    expect(landingPage("https://user:secret@shop.example.com/p")).toBe(
      "https://shop.example.com/p",
    );
    expect(landingPage("{lpurl}?x=1")).toBeUndefined();
    expect(landingPage("mailto:someone@example.com")).toBeUndefined();
    expect(landingPage(`https://shop.example.com/${"a".repeat(2000)}`)).toBeUndefined();
  });

  it("skips a blank headline for the next", () => {
    const row = toAdRow({
      campaign: { id: "1" },
      adGroup: { id: "2" },
      adGroupAd: {
        ad: {
          id: "3",
          type: "RESPONSIVE_DISPLAY_AD",
          responsiveDisplayAd: { headlines: [{ text: "  " }, { text: "Demo Second" }] },
        },
      },
      customer: { currencyCode: "USD" },
      segments: { date: "2026-12-05" },
    });
    expect(row.adName).toBe("Demo Second");
  });

  it("writes an ad type as words", () => {
    expect(typeWords("RESPONSIVE_SEARCH_AD")).toBe("Responsive search ad");
  });
});

describe("devices", () => {
  it("keeps Google's unknown device as OTHER, summed exactly with it", async () => {
    const rows = await read<DeviceRow>("device_daily");
    const other = rows.filter((r) => r.campaignId === "20000000001" && r.device === "OTHER");
    expect(other).toEqual([
      expect.objectContaining({
        impressions: 54,
        clicks: 2,
        costMicros: "750000",
        allConversions: "0.5",
        allConversionsValue: "0.3",
      }),
    ]);
    expect(rows.map((r) => r.device)).toEqual([
      "MOBILE",
      "DESKTOP",
      "OTHER",
      "CONNECTED_TV",
      "MOBILE",
    ]);
  });

  it("adds decimals exactly, where a float would drift", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
    expect(addDecimal("1.333333", "2")).toBe("3.333333");
    expect(addDecimal("0", "0")).toBe("0");
    expect(addDecimal("0.5", "0.5")).toBe("1");
  });

  it("adds negative decimals, as retracted conversions are", () => {
    expect(addDecimal("0.2", "-0.5")).toBe("-0.3");
    expect(addDecimal("-0.25", "0")).toBe("-0.25");
    expect(addDecimal("1", "-1.5")).toBe("-0.5");
    expect(addDecimal("-2", "-3")).toBe("-5");
    expect(addDecimal("-1.5", "1.5")).toBe("0");
    expect(addDecimal("3", "-1.25")).toBe("1.75");
  });

  it("folds an unknown device with negative conversions into a valid OTHER row", () => {
    const result = (device: string, conversions: number) => ({
      campaign: { id: "1", advertisingChannelType: "SEARCH" },
      metrics: { conversions, impressions: "1" },
      customer: { currencyCode: "USD" },
      segments: { date: "2026-12-05", device },
    });
    const rows = toDeviceRows([result("OTHER", 0.2), result("UNKNOWN", -0.5)]);
    expect(rows).toEqual([
      expect.objectContaining({ device: "OTHER", conversions: "-0.3", impressions: 2 }),
    ]);
  });
});

describe("cadence", () => {
  it("reads detail every 6 hours, and the totals on every sync", async () => {
    const dest = new MemoryDestination();
    const at = (now: string, state: Parameters<typeof runSync>[4]["state"], name: string) =>
      runSync(connector, name, context(), dest, {
        today: "2026-12-07",
        mode: "incremental",
        state,
        now: () => now,
        sleep: async () => {},
      });
    const first = await at("2026-12-07T01:00:00.000Z", null, "ad_daily");
    expect(first.windows.length).toBeGreaterThan(0);
    const soon = await at("2026-12-07T03:00:00.000Z", first.state, "ad_daily");
    expect(soon.windows).toEqual([]);
    const later = await at("2026-12-07T07:00:00.000Z", first.state, "ad_daily");
    expect(later.windows.length).toBeGreaterThan(0);
    const totals = await at("2026-12-07T01:00:00.000Z", null, "campaign_performance_daily");
    const again = await at("2026-12-07T02:00:00.000Z", totals.state, "campaign_performance_daily");
    expect(again.windows.length).toBeGreaterThan(0);
  });
});
