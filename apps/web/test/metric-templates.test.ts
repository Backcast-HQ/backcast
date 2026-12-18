// The Fields page's metric templates (ADR 0045, amended at build): what each says a brand must
// connect, the ad platforms it ticks, and a key no custom metric of the brand has.
import { fitTemplates } from "@backcast/semantic";
import { describe, expect, it } from "vitest";
import { templateView } from "../lib/metric-builder-data.ts";

const NAMES: Record<string, string> = {
  shopify: "Shopify",
  ga4: "GA4",
  "meta-ads": "Meta Ads",
  "google-ads": "Google Ads",
  klaviyo: "Klaviyo",
};
const nameOf = (s: string) => NAMES[s] ?? s;

function views(providers: string[], taken: string[] = []) {
  return new Map(
    fitTemplates(providers).map((f) => [f.template.id, templateView(f, new Set(taken), nameOf)]),
  );
}

describe("templateView", () => {
  it("can be used once the brand has its sources, its ad platforms each listed by name", () => {
    expect(views(["shopify", "meta-ads", "google-ads"]).get("roas_shopify")).toEqual({
      id: "roas_shopify",
      group: "paid",
      label: "ROAS (Shopify sales)",
      description: "Shopify net sales ÷ ad spend",
      needs: null,
      platforms: [
        { key: "google-ads", name: "Google Ads" },
        { key: "meta-ads", name: "Meta Ads" },
      ],
      minPlatforms: 1,
      key: "roas_shopify",
    });
  });

  it("says what to connect before it can be used", () => {
    const shown = views(["shopify"]);
    expect(shown.get("roas_shopify")?.needs).toBe("Connect an ad platform to use");
    expect(shown.get("roas_ga4")?.needs).toBe("Connect GA4 and an ad platform to use");
    expect(shown.get("conversion_rate_shopify")?.needs).toBe("Connect GA4 to use");
    expect(shown.get("aov_shopify")?.needs).toBeNull();
    expect(views(["meta-ads"]).get("total_ad_spend")?.needs).toBe(
      "Connect another ad platform to use",
    );
  });

  it("numbers its key after one the brand already has", () => {
    expect(views(["shopify"], ["aov_shopify"]).get("aov_shopify")?.key).toBe("aov_shopify_2");
    expect(views(["shopify"], ["aov_shopify", "aov_shopify_2"]).get("aov_shopify")?.key).toBe(
      "aov_shopify_3",
    );
  });
});
