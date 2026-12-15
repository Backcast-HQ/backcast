import { describe, expect, it } from "vitest";
import { lookupTablesEnabled, sourcedMetricsEnabled } from "../src/flags.ts";

describe("feature flags", () => {
  it("keeps sourced metric keys off unless set to on", () => {
    expect(sourcedMetricsEnabled({})).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "off" })).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "true" })).toBe(false);
    expect(sourcedMetricsEnabled({ BACKCAST_SOURCED_METRICS: "on" })).toBe(true);
  });

  it("keeps lookup tables off unless set to on", () => {
    // On by default since ADR 0043 shipped; only `off` turns it off.
    expect(lookupTablesEnabled({})).toBe(true);
    expect(lookupTablesEnabled({ BACKCAST_LOOKUP_TABLES: "on" })).toBe(true);
    expect(lookupTablesEnabled({ BACKCAST_LOOKUP_TABLES: "yes" })).toBe(true);
    expect(lookupTablesEnabled({ BACKCAST_LOOKUP_TABLES: "off" })).toBe(false);
  });
});
