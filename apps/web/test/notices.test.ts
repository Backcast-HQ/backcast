import { describe, expect, it } from "vitest";
import { listOf, warningNotices } from "../lib/notices.ts";

const label = (key: string) =>
  ({ revenue: "Revenue", aov: "Average order value", roas: "Return on ad spend" })[key] ?? key;
const unbound = (metric: string) => ({
  code: "unbound_metric" as const,
  metric,
  input: "revenue",
  reason: "not built yet",
});

describe("warningNotices", () => {
  it("names every metric a missing input affects, in one sentence", () => {
    expect(
      warningNotices([unbound("revenue"), unbound("aov"), unbound("roas"), unbound("aov")], label),
    ).toEqual([
      "Revenue can't be read from the warehouse yet, so Revenue, Average order value and Return on ad spend show no value.",
    ]);
    expect(warningNotices([unbound("aov")], label)).toEqual([
      "Revenue can't be read from the warehouse yet, so Average order value shows no value.",
    ]);
  });

  it("says which days data retention removed", () => {
    expect(
      warningNotices(
        [{ code: "data_retention", months: 13, removed_before: "2025-12-01" }],
        label,
        "en-US",
      ),
    ).toEqual([
      "Days before Dec 1, 2025 were removed by the data retention setting (13 months), so any period here that reaches back past it, compared ones included, counts only the days kept.",
    ]);
  });

  it("explains missing exchange rates", () => {
    expect(
      warningNotices(
        [
          { code: "missing_fx_rate", currency: "EUR", date: "2026-11-03" },
          { code: "missing_fx_rate", currency: "EUR", date: "2026-11-03" },
        ],
        label,
      ),
    ).toEqual([
      "Amounts in EUR have no exchange rate for some days, from 2026-11-03, so totals that include them show no value.",
    ]);
  });

  it("says when attributed purchases add up across ad platforms", () => {
    expect(
      warningNotices(
        [{ code: "attribution_overlap", metric: "roas", providers: ["google-ads", "meta-ads"] }],
        label,
      ),
    ).toEqual([
      `${label("roas")} adds up what each ad platform credits itself with, so a purchase more than one claims counts more than once.`,
    ]);
  });

  it("says reach shows only on rows covering one stored period of one account or campaign", () => {
    const w = {
      code: "not_by_period" as const,
      input: "reach",
      periods: ["month" as const, "week" as const],
    };
    expect(
      warningNotices([{ ...w, metric: "frequency" }], (k) => (k === "frequency" ? "Frequency" : k)),
    ).toEqual([
      "Frequency is reported by each week or month for one account or one campaign, and can't be added up across periods, campaigns or platforms, so it shows no value on rows that cover more.",
    ]);
  });

  it("says a search share Google reported only as a bound is a bound", () => {
    expect(
      warningNotices(
        [{ code: "approximate_bound", metric: "search_impression_share" }],
        () => "Search impression share",
      ),
    ).toEqual([
      "Search impression share is approximate: Google estimates the impressions it's out of, and on at least one day reported only that the share was under 10% (or the share lost over 90%), so this is a bound, not the share.",
    ]);
  });

  it("says a count the platform rounds is approximate", () => {
    expect(
      warningNotices(
        [{ code: "rounded_count", metric: "followers", providers: ["youtube"] }],
        () => "Followers",
      ),
    ).toEqual(["Followers is approximate: YouTube rounds the count it reports."]);
  });

  it("names a platform an ad breakdown leaves out", () => {
    const w = {
      code: "not_by_dimension" as const,
      metric: "spend",
      input: "spend",
      dimension: "ad.ad_group",
      platform: "linkedin-ads",
    };
    expect(warningNotices([w], (k) => (k === "spend" ? "Spend" : "ad group"))).toEqual([
      "Spend by ad group leaves out LinkedIn Ads, which doesn't report it.",
    ]);
  });

  it("says a metric that isn't read by campaign can't be split by a campaign dimension", () => {
    const own = { code: "not_by_dimension" as const, input: "spend", dimension: "web.medium" };
    expect(
      warningNotices([{ ...own, metric: "spend" }], (k) => (k === "web.medium" ? "GA4 medium" : k)),
    ).toEqual([
      "spend comes from a source that doesn't report GA4 medium, so it can't be split or filtered by it and shows no value here.",
    ]);
    const w = { code: "not_by_dimension" as const, input: "revenue", dimension: "channel" };
    expect(
      warningNotices(
        [
          { ...w, metric: "revenue" },
          { ...w, metric: "revenue" },
        ],
        label,
      ),
    ).toEqual([
      "Revenue isn't read campaign by campaign, so it can't be split or filtered by channel and shows no value here.",
    ]);
  });

  it("names the connections a custom metric adds up", () => {
    const id = (n: number) => `8d1c3f0e-5a7b-4c2d-9e6f-00000000000${n}`;
    expect(
      warningNotices(
        [
          {
            code: "custom_metric_mixed_sources",
            metric: "custom.spend",
            connections: [
              { id: id(1), name: "Agency sheet" },
              { id: id(2), name: "Offline sheet" },
              { id: id(3), name: "Events.csv" },
            ],
          },
        ],
        label,
      ),
    ).toEqual([
      "custom.spend adds up Agency sheet, Offline sheet and Events.csv, which may count in different currencies or units.",
    ]);
  });
});

describe("listOf", () => {
  it("lists names in a sentence", () => {
    expect(listOf([])).toBe("");
    expect(listOf(["a"])).toBe("a");
    expect(listOf(["a", "b"])).toBe("a and b");
    expect(listOf(["a", "b", "c"])).toBe("a, b and c");
  });
});
