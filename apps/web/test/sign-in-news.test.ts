// What the page after signing in says about it (ADR 0065), from a cookie anyone could write.
import { afterEach, describe, expect, it, vi } from "vitest";
import { newsCookie, newsMessage, newsValue } from "../lib/sign-in-news.ts";

afterEach(() => vi.unstubAllEnvs());

describe("news of a sign-in", () => {
  it("says what was joined, and what a takeover ended", () => {
    expect(newsMessage(newsValue("google", null))).toBe("You can sign in with Google from now on.");
    const ended = { apiKeys: 1, shareLinks: 2, invitations: 0 };
    expect(newsMessage(newsValue("microsoft", ended))).toBe(
      "This account is yours. Sign in with Microsoft from now on. 1 API key and 2 share links it had made stopped working.",
    );
    const nothing = { apiKeys: 0, shareLinks: 0, invitations: 0 };
    expect(newsMessage(newsValue("google", nothing))).toBe(
      "This account is yours. Sign in with Google from now on.",
    );
  });

  it("never says anything else a cookie holds", () => {
    for (const value of [
      undefined,
      "",
      "password",
      "google.1",
      "google.1.2.3.4",
      "Call us",
      "google\n",
    ]) {
      expect(newsMessage(value), value).toBeNull();
    }
  });

  it("is shared across a workspace's hosts where the sign-in is", () => {
    expect(newsCookie()).toEqual({ name: "backcast-sign-in-news" });
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    expect(newsCookie()).toEqual({ name: "backcast-sign-in-news", domain: "example.com" });
  });
});
