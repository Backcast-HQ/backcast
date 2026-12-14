import { describe, expect, it } from "vitest";
import { sourcedMetricsEnabled } from "../src/flags.ts";

describe("feature flags", () => {
  it("keeps sourced metric keys off unless set to on", () => {
    expect(sourcedMetricsEnabled({})).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "off" })).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "true" })).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "on" })).toBe(true);
  });
});
