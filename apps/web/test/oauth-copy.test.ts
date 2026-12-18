import { describe, expect, it } from "vitest";
import { OAUTH_PROVIDERS } from "../lib/oauth.ts";
import { signInNote } from "../lib/oauth-copy.ts";

describe("signInNote", () => {
  it("explains full access only where a provider asks for it", () => {
    expect(signInNote("google-ads")).toContain("Google Ads has no read-only permission");
    expect(signInNote("merchant-center")).toContain("The Merchant API has no read-only permission");
    expect(signInNote("microsoft-ads")).toContain(
      "Microsoft Advertising has no read-only permission",
    );
    expect(signInNote("amazon-ads")).toContain("Amazon Ads has no read-only permission");
    const full = ["google-ads", "merchant-center", "microsoft-ads", "amazon-ads"];
    for (const provider of Object.keys(OAUTH_PROVIDERS).filter((p) => !full.includes(p))) {
      expect(signInNote(provider), provider).toBe("Backcast only reads data.");
    }
  });
});
