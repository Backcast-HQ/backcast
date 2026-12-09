import { describe, expect, it } from "vitest";
import { OAUTH_PROVIDERS } from "../lib/oauth.ts";
import { signInNote } from "../lib/oauth-copy.ts";

describe("signInNote", () => {
  it("explains full access only where a provider asks for it", () => {
    expect(signInNote("google-ads")).toContain("Google Ads has no read-only permission");
    for (const provider of Object.keys(OAUTH_PROVIDERS).filter((p) => p !== "google-ads")) {
      expect(signInNote(provider), provider).toBe(
        "Backcast only reads data. Or paste credentials instead:",
      );
    }
  });
});
