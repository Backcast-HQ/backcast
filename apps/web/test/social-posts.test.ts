// The Posts tab's links to a post on its platform (ADR 0052): a Facebook post by its id, a LinkedIn
// post by its URN, a YouTube video by its id, and an Instagram or TikTok post by the permalink its
// platform gave (ADR 0054), only on that platform's own host.
import { describe, expect, it } from "vitest";
import { postUrl, sourceLabel } from "../lib/social-posts.ts";

describe("post links", () => {
  it("links Facebook and LinkedIn posts and YouTube videos by their ids, never anything else", () => {
    expect(postUrl("facebook-pages", "100000000000001_200000000000011")).toBe(
      "https://www.facebook.com/100000000000001_200000000000011",
    );
    expect(postUrl("youtube", "aaaaaaaaaa1")).toBe("https://www.youtube.com/watch?v=aaaaaaaaaa1");
    expect(postUrl("instagram", "18000000000000011")).toBeNull();
    expect(postUrl("facebook-pages", "javascript:alert(1)")).toBeNull();
    expect(postUrl("youtube", "a/../../x")).toBeNull();
    expect(postUrl("linkedin-pages", "urn:li:share:7000000000000000001")).toBe(
      "https://www.linkedin.com/feed/update/urn:li:share:7000000000000000001",
    );
    expect(postUrl("linkedin-pages", "urn:li:ugcPost:7000000000000000003")).toBe(
      "https://www.linkedin.com/feed/update/urn:li:ugcPost:7000000000000000003",
    );
    expect(postUrl("linkedin-pages", "urn:li:share:1/../x")).toBeNull();
  });

  it("links Instagram and TikTok posts by the permalink the platform gave, only on its own host", () => {
    const ig = (permalink: string | null) => postUrl("instagram", "18000000000000011", permalink);
    expect(ig("https://www.instagram.com/p/DemoCarousel1/")).toBe(
      "https://www.instagram.com/p/DemoCarousel1/",
    );
    expect(ig("https://instagram.com/reel/DemoReel0001/")).toBe(
      "https://instagram.com/reel/DemoReel0001/",
    );
    const tiktok = "https://www.tiktok.com/@demo.roasters/video/7400000000000000100";
    expect(postUrl("tiktok", "7400000000000000100", tiktok)).toBe(tiktok);
    // No permalink, or one anywhere but the post's own platform, gives no link.
    for (const bad of [
      null,
      "",
      "not a url",
      "http://www.instagram.com/p/DemoCarousel1/",
      "javascript:alert(1)",
      "https://www.instagram.com.example.com/p/x/",
      "https://evil.example/https://www.instagram.com/p/x/",
      "https://user@www.instagram.com/p/x/",
      "https://www.instagram.com:8443/p/x/",
      "https://www.tiktok.com/@demo.roasters/video/1",
      `https://www.instagram.com/p/${"x".repeat(2048)}/`,
    ]) {
      expect(ig(bad), String(bad)).toBeNull();
    }
    expect(postUrl("tiktok", "7400000000000000100", "https://www.instagram.com/p/x/")).toBeNull();
    // A platform whose links are built from the id never uses a stored address instead.
    expect(postUrl("facebook-pages", "not-an-id", "https://www.facebook.com/x")).toBeNull();
  });

  it("names a source with its platform", () => {
    expect(sourceLabel({ id: "x", name: "Demo Page", provider: "facebook-pages" })).toBe(
      "Demo Page · Facebook Pages",
    );
  });
});
