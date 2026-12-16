import { describe, expect, it } from "vitest";
import {
  customMetricsEnabled,
  lookupTablesEnabled,
  sourceFieldsEnabled,
  sourcedMetricsEnabled,
} from "../src/flags.ts";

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

  it("keeps custom metrics on unless set to off", () => {
    // On by default since ADR 0044's Stack B shipped; only `off` turns it off.
    expect(customMetricsEnabled({})).toBe(true);
    expect(customMetricsEnabled({ BACKCAST_CUSTOM_METRICS: "on" })).toBe(true);
    expect(customMetricsEnabled({ BACKCAST_CUSTOM_METRICS: "off" })).toBe(false);
  });

  it("keeps source fields on unless set to off", () => {
    expect(sourceFieldsEnabled({})).toBe(true);
    expect(sourceFieldsEnabled({ BACKCAST_SOURCE_FIELDS: "on" })).toBe(true);
    expect(sourceFieldsEnabled({ BACKCAST_SOURCE_FIELDS: "yes" })).toBe(true);
    expect(sourceFieldsEnabled({ BACKCAST_SOURCE_FIELDS: "off" })).toBe(false);
  });
});
