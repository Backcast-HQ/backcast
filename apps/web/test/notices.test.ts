import { describe, expect, it } from "vitest";
import { warningNotices } from "../lib/notices.ts";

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
});
