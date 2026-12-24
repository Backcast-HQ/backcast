import { describe, expect, it } from "vitest";
import { providerName } from "../lib/connections.ts";
import { PROVIDERS } from "../lib/connectors.ts";
import { GOOGLE_SEVERAL, platformTile } from "../lib/platform-tiles.ts";

describe("platformTile", () => {
  it("gives the Google products and Shopify their own labels", () => {
    expect(platformTile("google-ads", "Google Ads")).toBe("Ads");
    expect(platformTile("ga4", "Google Analytics 4")).toBe("GA4");
    expect(platformTile("gsc", "Google Search Console")).toBe("GSC");
    expect(platformTile("sheets", "Google Sheets")).toBe("Sh");
    expect(platformTile("shopify", "Shopify")).toBe("Shop");
    expect(platformTile("mailchimp", "Mailchimp")).toBe("Mail");
  });

  it("keeps the initials of every other platform", () => {
    expect(platformTile("klaviyo", "Klaviyo")).toBe("KL");
    expect(platformTile("meta-ads", "Meta Ads")).toBe("MA");
    expect(platformTile("someday", "Some Day")).toBe("SD");
  });

  it("tells every platform on Add a connection apart, case aside", () => {
    const rows = [
      { id: GOOGLE_SEVERAL, name: "Google, several products" },
      ...PROVIDERS.map((p) => ({ id: p.id, name: p.name })),
    ];
    const labels = rows.map((r) => platformTile(r.id, r.name).toLocaleLowerCase());
    expect(new Set(labels).size).toBe(rows.length);
  });

  it("tells every connected platform apart by its Connections name too", () => {
    const labels = PROVIDERS.map((p) => platformTile(p.id, providerName(p.id)).toLocaleLowerCase());
    expect(new Set(labels).size).toBe(PROVIDERS.length);
  });

  it("fits a tile: four characters at most", () => {
    for (const p of PROVIDERS)
      expect(Array.from(platformTile(p.id, p.name)).length).toBeLessThan(5);
  });
});
