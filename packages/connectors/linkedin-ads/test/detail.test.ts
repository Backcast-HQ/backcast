// Creatives (ADR 0035): delivery and conversions per creative from the statistics finder, with
// names, formats and landing pages from the creatives finder, and video quartiles.
import { PermanentError } from "@backcast/connectors-sdk";
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  type CreativeActionsRow,
  type CreativeRow,
  readAnalytics,
  toCreativeInfo,
  toCreativeRow,
  typeOfAdFormat,
  withMetadata,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const window = { from: "2026-09-09", to: "2026-12-07" };

async function read<Row>(name: string) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(name);
  const seen: string[] = [];
  const http = recordedHttp(recordings as Recording[]);
  const ctx = testContext({
    config: { adAccountId: "512345678" },
    credentials,
    http: (req: Request) => {
      seen.push(req.url);
      return http(req);
    },
  });
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as Row[], seen };
}

describe("creatives", () => {
  it("reads each creative's day with its campaign, name, format and landing page", async () => {
    const { rows, seen } = await read<CreativeRow>("creative_report_daily");
    const stats = seen.filter((u) => u.includes("q=statistics"));
    expect(stats.every((u) => u.includes("pivots=List(CAMPAIGN,CREATIVE)"))).toBe(true);
    // A week a request over the 90 days, so creatives times days stay under 15,000.
    expect(stats.length).toBe(13);
    expect(
      rows.map((r) => [r.campaignId, r.creativeId, r.creativeName, r.adType, r.finalUrl, r.spend]),
    ).toEqual([
      ["600000001", "70001", "Demo Text Ad", "TEXT_AD", "https://shop.example.com/demo", "31.25"],
      // No name: its format and id. The sponsored post's landing page and format come from the
      // creative's metadata, without its query string or fragment.
      [
        "600000002",
        "70002",
        "Video ad 70002",
        "VIDEO",
        "https://shop.example.com/video-offer",
        "12.5",
      ],
      // Not in the creatives finder, and its metadata read is refused: still loaded, unnamed.
      ["600000001", "70003", "Ad 70003", undefined, undefined, "0.9"],
    ]);
    // Metadata only for creatives the finder gave no landing page, busiest first.
    expect(seen.filter((u) => u.includes("fields=id,metadata"))).toEqual([
      expect.stringContaining("sponsoredCreative%3A70002"),
      expect.stringContaining("sponsoredCreative%3A70003"),
    ]);
    expect(rows[1]).toMatchObject({ videoViews: 300, videoP25: 200, videoP100: 50 });
  });

  it("stops reading metadata on a rate limit and keeps the stream going", async () => {
    const http = recordedHttp(recordings as Recording[]);
    const asked: string[] = [];
    const ctx = testContext({
      config: { adAccountId: "512345678" },
      credentials,
      http: (req: Request) => {
        if (req.url.includes("fields=id,metadata")) {
          asked.push(req.url);
          return Promise.resolve(new Response("{}", { status: 429 }));
        }
        return http(req);
      },
    });
    const stream = connector.streams.find((s) => s.name === "creative_report_daily");
    if (!stream) throw new Error("creative_report_daily");
    const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
    expect(rows).toHaveLength(3);
    expect(asked).toHaveLength(1);
  });

  it("reads a metadata format by the word it carries", () => {
    expect(typeOfAdFormat("SPONSORED_VIDEO")).toBe("VIDEO");
    expect(typeOfAdFormat("SPOTLIGHT_V2")).toBe("SPOTLIGHT");
    expect(typeOfAdFormat("TEXT_AD")).toBe("TEXT_AD");
    expect(typeOfAdFormat("SPONSORED_CAROUSEL")).toBe("CAROUSEL");
    expect(typeOfAdFormat("SINGLE_IMAGE")).toBe("SINGLE_IMAGE");
    expect(typeOfAdFormat("DOCUMENT")).toBe("OTHER");
    expect(
      withMetadata({ name: "A", finalUrl: "https://a.example.com/" }, { metadata: {} }),
    ).toEqual({
      name: "A",
      finalUrl: "https://a.example.com/",
    });
  });

  it("reads each creative's conversions as the campaign's are read", async () => {
    const { rows } = await read<CreativeActionsRow>("creative_actions_daily");
    expect(
      rows.map((r) => [r.creativeId, r.actionType, r.conversions, r.conversionsValue]),
    ).toEqual([
      ["70001", "external_website_conversions", "2", "180.00"],
      ["70002", "one_click_leads", "3", "0"],
    ]);
  });

  it("halves a creative span whose answer comes back at the 15,000 cap", async () => {
    const asked: string[] = [];
    const ctx = testContext({
      config: { adAccountId: "1" },
      credentials,
      http: async (req: Request) => {
        const range = /dateRange=([^&]+)/.exec(req.url)?.[1] ?? "";
        asked.push(range);
        const full = asked.length === 1;
        return Response.json({ elements: full ? Array.from({ length: 15_000 }, () => ({})) : [] });
      },
    });
    await readAnalytics(
      ctx,
      "1",
      { from: "2026-12-01", to: "2026-12-07" },
      ["impressions"],
      "creative",
    );
    expect(asked).toHaveLength(3);
  });

  it("reads a creative's format off its content before its campaign's", () => {
    const info = (content: object, format?: string) =>
      toCreativeInfo(
        { id: "urn:li:sponsoredCreative:1", campaign: "urn:li:sponsoredCampaign:2", content },
        () => format,
      )?.[1];
    expect(
      info({ spotlight: { landingPage: "https://x.example.com/a?b=c" } }, "SINGLE_VIDEO"),
    ).toEqual({
      adType: "SPOTLIGHT",
      finalUrl: "https://x.example.com/a",
    });
    expect(info({ videoAd: { reference: "urn:li:ugcPost:3" } })).toEqual({ adType: "VIDEO" });
    expect(info({ reference: "urn:li:share:3" }, "CAROUSEL")).toEqual({ adType: "CAROUSEL" });
    expect(info({ reference: "urn:li:share:3" }, "STANDARD_UPDATE")).toEqual({
      adType: "SINGLE_IMAGE",
    });
    expect(info({ reference: "urn:li:share:3" }, "JOBS")).toEqual({ adType: "OTHER" });
    expect(toCreativeInfo({ nope: true }, () => undefined)).toBeNull();
  });

  it("fails without retries on pivots that aren't a campaign and creative", () => {
    const element = {
      pivotValues: ["urn:li:sponsoredCampaign:1"],
      dateRange: {
        start: { year: 2026, month: 12, day: 1 },
        end: { year: 2026, month: 12, day: 1 },
      },
    };
    expect(() => toCreativeRow(element, new Map(), "USD")).toThrow(PermanentError);
  });
});
