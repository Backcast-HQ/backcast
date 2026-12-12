import { describe, expect, it } from "vitest";
import { formatChange, formatDuration, formatValue, relativeChange } from "../src/format.ts";

const en = { currency: "USD", locale: "en-US" };

describe("formatValue", () => {
  it("formats each catalog unit", () => {
    expect(formatValue("14075.39", { ...en, unit: "currency" })).toBe("$14,075");
    expect(formatValue("17.55036159", { ...en, unit: "currency" })).toBe("$17.55");
    expect(formatValue("23145", { ...en, unit: "count" })).toBe("23,145");
    expect(formatValue("1.476389", { ...en, unit: "percent" })).toBe("1.48%");
    expect(formatValue("3.2", { ...en, unit: "ratio" })).toBe("3.20×");
  });

  it("uses the currency and locale it's given", () => {
    expect(formatValue("1234.5", { unit: "currency", currency: "EUR", locale: "de-DE" })).toBe(
      "1.235\u00a0€",
    );
  });

  it("keeps axis labels in one compact form", () => {
    const axis = { ...en, unit: "currency" as const, compact: true };
    expect(["0", "500", "1000", "1500"].map((v) => formatValue(v, axis))).toEqual([
      "$0",
      "$500",
      "$1K",
      "$1.5K",
    ]);
    expect(formatValue("23145", { ...en, unit: "count", compact: true })).toBe("23.1K");
    expect(formatValue("1.5", { ...en, unit: "percent", compact: true })).toBe("1.50%");
  });

  it("shows a count as a whole number, a fractional one too, in full or short form", () => {
    // A platform's modeled conversions can come in fractional.
    const count = { ...en, unit: "count" as const };
    expect(formatValue("29.65", count)).toBe("30");
    expect(formatValue("53.56", count)).toBe("54");
    expect(formatValue("0.4", count)).toBe("0");
    expect(formatValue("29.65", { ...count, compact: true })).toBe("30");
    expect(formatValue("999.4", { ...count, compact: true })).toBe("999");
    expect(formatValue("1500", { ...count, compact: true })).toBe("1.5K");
  });

  it("writes a set number of decimals in any unit, long or short", () => {
    expect(formatValue("1234.5", { ...en, unit: "currency", decimals: 2 })).toBe("$1,234.50");
    expect(formatValue("6349", { ...en, unit: "count", decimals: 1 })).toBe("6,349.0");
    expect(formatValue("6349", { ...en, unit: "count", compact: true, decimals: 2 })).toBe("6.35K");
    expect(formatValue("2.718", { ...en, unit: "ratio", decimals: 1 })).toBe("2.7×");
    expect(formatValue("2.5", { ...en, unit: "percent", decimals: 0 })).toBe("3%");
  });

  it("gives null for no data, never zero", () => {
    expect(formatValue(null, { ...en, unit: "count" })).toBeNull();
    expect(formatValue("not a number", { ...en, unit: "count" })).toBeNull();
    expect(formatValue("0", { ...en, unit: "count" })).toBe("0");
  });
});

describe("relativeChange", () => {
  it("is the change over the previous value", () => {
    expect(relativeChange("110", "100")).toBeCloseTo(0.1);
    expect(relativeChange("90", "100")).toBeCloseTo(-0.1);
    expect(relativeChange("-5", "-10")).toBeCloseTo(0.5);
  });

  it("is null without both values, or from zero", () => {
    expect(relativeChange(null, "100")).toBeNull();
    expect(relativeChange("100", null)).toBeNull();
    expect(relativeChange("100", "0")).toBeNull();
  });
});

describe("formatValue approximate", () => {
  it("puts ≈ before an estimated value, and nothing before no data", () => {
    expect(formatValue("42.13", { ...en, unit: "percent", approximate: true })).toBe("≈42.13%");
    expect(formatValue(null, { ...en, unit: "percent", approximate: true })).toBeNull();
    expect(formatValue("42.13", { ...en, unit: "percent" })).toBe("42.13%");
  });
});

describe("formatChange", () => {
  it("shows the size of a change, one decimal below 10%", () => {
    expect(formatChange(0.0123, "en-US")).toBe("1.2%");
    expect(formatChange(-0.0123, "en-US")).toBe("1.2%");
    expect(formatChange(0.256, "en-US")).toBe("26%");
  });
});

describe("formatDuration", () => {
  it("shows minutes and seconds, or seconds alone under a minute", () => {
    expect(formatValue("65.4", { unit: "seconds", currency: "USD", locale: "en-US" })).toBe(
      "1m 05s",
    );
    expect(formatDuration(42, "en-US")).toBe("42s");
    expect(formatDuration(3725, "en-US")).toBe("62m 05s");
    expect(formatDuration(0, "en-US")).toBe("0s");
  });
});
