import { describe, expect, it } from "vitest";
import { RELEASES_URL, versionLink } from "../lib/version.ts";

describe("versionLink", () => {
  it("names a release and links its page", () => {
    expect(versionLink("0.10.0")).toEqual({
      label: "Backcast v0.10.0",
      href: "https://github.com/Backcast-HQ/backcast/releases/tag/v0.10.0",
    });
  });

  it("keeps a prerelease's suffix in the label and the link", () => {
    expect(versionLink("0.11.0-next.1")).toEqual({
      label: "Backcast v0.11.0-next.1",
      href: `${RELEASES_URL}/tag/v0.11.0-next.1`,
    });
  });

  it("says dev and links the releases list when unset, empty or dev", () => {
    for (const v of [undefined, "", "  ", "dev"]) {
      expect(versionLink(v)).toEqual({ label: "Backcast dev", href: RELEASES_URL });
    }
  });

  it("doesn't double a leading v", () => {
    expect(versionLink("v0.10.0").label).toBe("Backcast v0.10.0");
  });

  it("links the releases list for anything that isn't a release version", () => {
    expect(versionLink("main-abc123")).toEqual({
      label: "Backcast main-abc123",
      href: RELEASES_URL,
    });
  });
});
