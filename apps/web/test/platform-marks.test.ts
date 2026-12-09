import { describe, expect, it } from "vitest";
import { MARKS, platformTile } from "../lib/platform-marks.ts";

describe("platform tiles", () => {
  it("give each platform with a Simple Icons mark its mark", () => {
    for (const id of ["shopify", "google-ads", "meta-ads", "ga4", "gsc", "sheets"]) {
      expect(platformTile(id), id).toEqual({ kind: "mark", mark: MARKS[id] });
    }
  });

  it("show the Apps page's meta kind with the Meta mark", () => {
    expect(platformTile("meta")).toEqual({ kind: "mark", mark: MARKS["meta-ads"] });
  });

  it("show the Apps page's Google clients as a neutral G, not Google's logo", () => {
    expect(platformTile("google")).toEqual({ kind: "initials", text: "G" });
  });

  it("give CSV the neutral file icon, not a brand mark", () => {
    expect(platformTile("csv")).toEqual({ kind: "file" });
  });

  it("fall back to initials for a platform without a mark", () => {
    expect(platformTile("klaviyo")).toEqual({ kind: "initials" });
    expect(platformTile("not-a-platform")).toEqual({ kind: "initials" });
    // Not a lookup through the object's prototype.
    expect(platformTile("toString")).toEqual({ kind: "initials" });
  });

  it("keep each mark a path in a hex colour", () => {
    for (const [id, mark] of Object.entries(MARKS)) {
      expect(mark.hex, id).toMatch(/^#[0-9A-F]{6}$/);
      expect(mark.path, id).toMatch(/^M[\d.\sa-zA-Z-]+$/);
    }
  });
});
