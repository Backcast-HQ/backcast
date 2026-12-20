// A Semrush connection's SEO settings (ADR 0022): competitors typed as people paste them, what
// reading costs in words, and the words a refused Semrush stream shows on Connections and Health.
import { describe, expect, it } from "vitest";
import { syncErrorWords } from "../lib/connections.ts";
import { parseCompetitors, unitEstimateWords } from "../lib/seo-settings.ts";

describe("SEO settings", () => {
  it("reads competitors one per line or by commas, normalized and without repeats", () => {
    expect(
      parseCompetitors("https://www.Rival.example/shop\n\nother.example, rival.example\n"),
    ).toEqual({ domains: ["rival.example", "other.example"] });
    expect(parseCompetitors("")).toEqual({ domains: [] });
  });

  it("refuses what isn't a domain, and more than 10", () => {
    expect(parseCompetitors("rival.example\nnot a domain")).toEqual({
      error: '"not a domain" isn\'t a domain such as example.com.',
    });
    const eleven = Array.from({ length: 11 }, (_, i) => `rival${i}.example`).join("\n");
    expect(parseCompetitors(eleven)).toEqual({ error: "A brand keeps at most 10 competitors." });
  });

  it("says what a week and history cost, rankings included once they're known", () => {
    expect(unitEstimateWords({ competitors: 5, keywords: 100, campaigns: 1 }, "en-US")).toMatch(
      /^About 10,800 API units a week, and 3,900 once for history, for 6 domains and 100 tracked keywords\./,
    );
    expect(unitEstimateWords({ competitors: 0, keywords: 0, campaigns: 0 }, "en-US")).toMatch(
      /About 100 API units a week, and 650 once for history, for 1 domain\..*Rankings add 100 units for each tracked keyword/,
    );
  });

  it("words a refused Semrush stream by what's missing, and every other the usual way", () => {
    expect(
      syncErrorWords("platform_refused", { provider: "semrush", stream: "position_tracking" }),
    ).toMatch(/^No Position Tracking campaign .* domain figures and backlinks keep syncing\.$/);
    expect(
      syncErrorWords("platform_refused", { provider: "semrush", stream: "domain_monthly" }),
    ).toMatch(/market the plan includes under SEO settings/);
    expect(syncErrorWords("platform_refused", { provider: "klaviyo", stream: "campaigns" })).toBe(
      "The platform refused the request.",
    );
    expect(syncErrorWords("platform_refused")).toBe("The platform refused the request.");
  });
});
