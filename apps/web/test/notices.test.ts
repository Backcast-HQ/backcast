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
      warningNotices(
        [unbound("revenue"), unbound("aov"), unbound("roas"), unbound("aov")],
        label,
        "America/New_York",
      ),
    ).toEqual([
      "Revenue can't be read from the warehouse yet, so Revenue, Average order value and Return on ad spend show no value.",
    ]);
    expect(warningNotices([unbound("aov")], label, "UTC")).toEqual([
      "Revenue can't be read from the warehouse yet, so Average order value shows no value.",
    ]);
  });

  it("says which days data retention removed", () => {
    expect(
      warningNotices(
        [{ code: "data_retention", months: 13, removed_before: "2025-12-01" }],
        label,
        "UTC",
        "en-US",
      ),
    ).toEqual([
      "Days before Dec 1, 2025 were removed by your data retention setting (13 months), so any period here that reaches back past it, compared ones included, counts only the days kept.",
    ]);
  });

  it("explains missing exchange rates and other time zones", () => {
    expect(
      warningNotices(
        [
          { code: "missing_fx_rate", currency: "EUR", date: "2026-11-03" },
          { code: "missing_fx_rate", currency: "EUR", date: "2026-11-03" },
          {
            code: "time_zone_mismatch",
            connection_id: "8d1c3f0e-5a7b-4c2d-9e6f-000000000001",
            time_zone: "America/Los_Angeles",
          },
        ],
        label,
        "America/New_York",
      ),
    ).toEqual([
      "Amounts in EUR have no exchange rate for some days, from 2026-11-03, so totals that include them show no value.",
      "A connection reports its days in America/Los Angeles, not America/New York, so its days may be a few hours off.",
    ]);
  });

  it("says when attributed purchases add up across ad platforms", () => {
    expect(
      warningNotices(
        [{ code: "attribution_overlap", metric: "roas", providers: ["google-ads", "meta-ads"] }],
        label,
        "America/New_York",
      ),
    ).toEqual([
      `${label("roas")} adds up what each ad platform credits itself with, so a purchase more than one claims counts more than once.`,
    ]);
  });

  it("says a metric that isn't read by campaign can't be split by a campaign dimension", () => {
    const w = { code: "not_by_dimension" as const, input: "revenue", dimension: "channel" };
    expect(
      warningNotices(
        [
          { ...w, metric: "revenue" },
          { ...w, metric: "revenue" },
        ],
        label,
        "UTC",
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
        "UTC",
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
