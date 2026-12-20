import { describe, expect, it } from "vitest";
import { MARKS, platformMark } from "../lib/platform-marks.ts";
import { GOOGLE_SEVERAL } from "../lib/platform-tiles.ts";

describe("platform marks", () => {
  it("give each platform with a Simple Icons mark its mark", () => {
    for (const id of [
      "shopify",
      "google-ads",
      "meta-ads",
      "ga4",
      "gsc",
      "sheets",
      "tiktok-ads",
      "youtube",
      "hubspot",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
      "adroll",
    ]) {
      expect(platformMark(id), id).toBe(MARKS[id]);
    }
  });

  it("give none to a platform without one, so its tile keeps its label", () => {
    for (const id of [
      "klaviyo",
      "linkedin-ads",
      "choozle",
      "criteo",
      "merchant-center",
      "mntn",
      "facebook-pages",
      "instagram",
      "csv",
    ]) {
      expect(platformMark(id), id).toBeUndefined();
    }
  });

  it("show Meta's mark on the Meta app's row, which covers several connectors", () => {
    expect(platformMark("meta")).toBe(MARKS["meta-ads"]);
  });

  it("show TikTok's and Pinterest's marks on their organic connectors and their apps' rows", () => {
    expect(platformMark("tiktok")).toBe(MARKS["tiktok-ads"]);
    expect(platformMark("pinterest")).toBe(MARKS["pinterest-ads"]);
  });

  it("show the several-products row as a neutral G, not Google's logo", () => {
    expect(platformMark(GOOGLE_SEVERAL)).toBeUndefined();
  });

  it("fall back for an unknown id, without reading the object's prototype", () => {
    expect(platformMark("not-a-platform")).toBeUndefined();
    expect(platformMark("toString")).toBeUndefined();
  });

  it("keep each mark a path in a hex color", () => {
    for (const [id, mark] of Object.entries(MARKS)) {
      expect(mark.hex, id).toMatch(/^#[0-9A-F]{6}$/);
      expect(mark.path, id).toMatch(/^M[\d.\sa-zA-Z-]+$/);
    }
  });
});
