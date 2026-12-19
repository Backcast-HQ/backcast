// The Posts tab's links to a post on its platform (ADR 0052): a Facebook post by its id, a YouTube
// video by its id, and none for Instagram, whose links need a shortcode Backcast doesn't keep.
import { describe, expect, it } from "vitest";
import { postUrl, sourceLabel } from "../lib/social-posts.ts";

describe("post links", () => {
  it("links Facebook posts and YouTube videos, never anything else", () => {
    expect(postUrl("facebook-pages", "100000000000001_200000000000011")).toBe(
      "https://www.facebook.com/100000000000001_200000000000011",
    );
    expect(postUrl("youtube", "aaaaaaaaaa1")).toBe("https://www.youtube.com/watch?v=aaaaaaaaaa1");
    expect(postUrl("instagram", "18000000000000011")).toBeNull();
    expect(postUrl("facebook-pages", "javascript:alert(1)")).toBeNull();
    expect(postUrl("youtube", "a/../../x")).toBeNull();
  });

  it("names a source with its platform", () => {
    expect(sourceLabel({ id: "x", name: "Demo Page", provider: "facebook-pages" })).toBe(
      "Demo Page · Facebook Pages",
    );
  });
});
