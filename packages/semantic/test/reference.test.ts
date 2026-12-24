// The metric reference on the docs site is generated from the catalog: this fails when someone
// changes the catalog, a binding or a mapping and forgets `pnpm metric-docs`, and checks the
// generator says what the semantic layer does.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { METRICS } from "../src/catalog.ts";
import { metricEntries, metricPages } from "../src/reference.ts";
import { METRICS_DIR, renderMetricDocs } from "../scripts/metric-docs.ts";

const entry = (key: string) => {
  const e = metricEntries().find((x) => x.metric.key === key);
  if (!e) throw new Error(`no entry for ${key}`);
  return e;
};
const names = (p: string) => ({ name: p.toUpperCase(), href: `../connectors/${p}.mdx` });

describe("metric reference", () => {
  it("matches apps/docs/content/docs/metrics (run `pnpm metric-docs` after changing the catalog)", async () => {
    const pages = await renderMetricDocs();
    const fix = "out of date: run `pnpm metric-docs` and commit the result";
    expect(readdirSync(METRICS_DIR).sort(), `the metrics folder is ${fix}`).toEqual(
      [...pages.keys()].sort(),
    );
    for (const [name, text] of pages) {
      expect(readFileSync(`${METRICS_DIR}${name}`, "utf8"), `metrics/${name} is ${fix}`).toBe(text);
    }
  });

  it("lists every catalog metric once, under its key", () => {
    const pages = [...metricPages(names).values()].join("\n");
    for (const m of METRICS) {
      expect(pages.match(new RegExp(`\\[#${m.key}\\]`, "g")), m.key).toHaveLength(1);
    }
  });

  it("files a metric by the tables it reads, an ad rate under ads", () => {
    expect(entry("orders").area.slug).toBe("sales");
    expect(entry("aov").area.slug).toBe("sales");
    expect(entry("roas").area.slug).toBe("ads");
    expect(entry("open_rate").area.slug).toBe("email");
    expect(entry("search_ctr").area.slug).toBe("search");
    expect(entry("followers").area.slug).toBe("social");
    expect(entry("keywords_top_10").area.slug).toBe("seo");
    expect(entry("organic_keywords").area.slug).toBe("seo");
    expect(entry("organic_keywords_top_10").area.slug).toBe("no-source-yet");
  });

  it("names the connectors feeding a metric, and those that need the brand's setup", () => {
    expect(entry("open_rate").sources).toEqual([
      "attentive",
      "hubspot",
      "klaviyo",
      "mailchimp",
      "omnisend",
    ]);
    // A rate's notFrom sources feed its parts, never it (ADR 0058).
    expect(entry("sms_delivered").sources).toEqual(["attentive", "klaviyo", "omnisend"]);
    expect(entry("sms_delivery_rate").sources).toEqual(["klaviyo", "omnisend"]);
    // GA4's chosen key events, or CallRail's chosen calls and forms (ADR 0049).
    expect(entry("leads")).toMatchObject({ sources: [], afterSetup: ["callrail", "ga4"] });
    expect(entry("leads").unbound).toMatch(/no leads chosen/);
    expect(entry("calls")).toMatchObject({ sources: ["callrail"], afterSetup: [] });
    expect(entry("calls").area.slug).toBe("calls");
    expect(entry("form_submissions").area.slug).toBe("calls");
    expect(entry("leads").area.slug).toBe("web-analytics");
    expect(entry("ad_leads").afterSetup).toEqual(["google-ads"]);
    expect(entry("orders").sources).toEqual(["shopify"]);
    expect(entry("orders").attributed).toContain("google-ads");
    expect(entry("reach").sources).toContain("meta-ads");
  });

  it("splits by a dimension only where the query can, naming the platforms when not all", () => {
    const dims = (key: string) => entry(key).dimensions;
    expect(dims("spend")).toContainEqual({
      key: "ad.keyword",
      only: ["amazon-ads", "google-ads", "microsoft-ads"],
    });
    expect(dims("spend")).toContainEqual({ key: "campaign_name", only: null });
    expect(dims("orders").map((d) => d.key)).not.toContain("campaign_name");
    expect(dims("reach").map((d) => d.key)).toEqual(["platform", "campaign_name"]);
    // A rate splits only where both its parts report: whole-store ROAS by platform has no rows
    // with both Shopify's revenue and an ad platform's spend; attributed, it splits by campaign.
    expect(dims("roas")).toEqual([]);
    expect(entry("roas").attributedDimensions.map((d) => d.key)).toContain("campaign_name");
    // A split that leaves out a source added by setup names the ones it covers.
    expect(dims("ad_leads")).toContainEqual({
      key: "ad.ad",
      only: ["linkedin-ads", "meta-ads", "pinterest-ads"],
    });
    // Campaign groups are LinkedIn's alone.
    expect(dims("ad_conversions").map((d) => d.key)).not.toContain("ad.campaign_group");
  });

  it("gives a rate no source while any of its parts has none", () => {
    expect(entry("engagement_rate")).toMatchObject({ sources: [], afterSetup: [] });
    expect(entry("engagement_rate").area.slug).toBe("no-source-yet");
    expect(entry("cost_per_lead").sources).toEqual([]);
    expect(entry("cost_per_lead").afterSetup).toContain("ga4");
  });

  it("writes the calculation and notes from the catalog's own fields", () => {
    const pages = metricPages(names);
    const ads = pages.get("ads.mdx") ?? "";
    const section = (key: string) => ads.slice(ads.indexOf(`[#${key}]`)).split("\n## ")[0] ?? "";
    expect(section("cpm")).toContain("[Spend](#spend) ÷ [Impressions](#impressions) × 1000");
    expect(section("roas")).toContain("[Revenue](./sales.mdx#revenue) ÷ [Spend](#spend)");
    expect(section("search_impression_share")).toContain("≈ Approximate");
    expect(section("cost_per_video_view")).toContain("only the rows that report [Video views]");
    expect(section("cost_per_ad_conversion")).toContain("only the platforms");
    expect(section("frequency")).toContain("both parts are stored at the platform's own period");
    expect(pages.get("sales.mdx")).toContain("a distinct count counts each one once");
    expect(section("spend")).toContain("**Currency:**");
    expect(pages.get("social.mdx")).toContain("YOUTUBE feeds it: the platform rounds the count");
    expect(pages.get("no-source-yet.mdx")).toContain("never zero");
  });

  it("links only to connector pages that exist", async () => {
    const text = [...(await renderMetricDocs()).values()].join("\n");
    for (const [, page] of text.matchAll(/\]\(\.\.\/(connectors\/[^)#]+)\)/g)) {
      expect(existsSync(`${METRICS_DIR}../${page}`), page).toBe(true);
    }
  });
});
