import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fillDays, MAX_CARRY_DAYS, parseEcbRates } from "../src/index.ts";

// The ECB's published file format with made-up rates and a currency that stops publishing, for
// the edge cases. It is reference data's format, not a connector API recording.
const sample = readFileSync(new URL("./fixtures/ecb-sample.xml", import.meta.url), "utf8");

describe("parseEcbRates", () => {
  it("reads every currency on every day", () => {
    expect(parseEcbRates(sample)).toEqual([
      { date: "2026-03-09", quote: "USD", rate: "1.0900" },
      { date: "2026-03-09", quote: "GBP", rate: "0.8550" },
      { date: "2026-03-06", quote: "USD", rate: "1.0850" },
      { date: "2026-03-06", quote: "GBP", rate: "0.8500" },
      { date: "2026-03-06", quote: "RUB", rate: "98.5" },
    ]);
  });

  it("refuses a truncated file, so partial rates are never written", () => {
    expect(() => parseEcbRates(sample.slice(0, sample.length - 30))).toThrow(/complete/);
  });

  it("refuses something that isn't the ECB's file", () => {
    expect(() => parseEcbRates("<html><body>maintenance</body></html>")).toThrow();
  });

  it("refuses bad dates, currencies and rates", () => {
    for (const bad of [
      sample.replace('time="2026-03-09"', 'time="2026-02-30"'),
      sample.replace('currency="USD" rate="1.0900"', 'currency="usd" rate="1.0900"'),
      sample.replace('rate="1.0900"', 'rate="-1"'),
      sample.replace('rate="1.0900"', 'rate="0"'),
      sample.replace('rate="1.0900"', 'rate="1e3"'),
      // A changed format must not drop a currency silently.
      sample.replace('currency="USD" rate="1.0900"', 'rate="1.0900" currency="USD"'),
      sample.replace('<Cube time="2026-03-06">', '<Cube time="2026-03-06" extra="1">'),
    ]) {
      expect(() => parseEcbRates(bad)).toThrow();
    }
  });
});

describe("fillDays", () => {
  const published = parseEcbRates(sample);

  it("fills every calendar day, carrying Friday's rate over the weekend", () => {
    const usd = fillDays(published, "2026-03-06", "2026-03-10").filter((r) => r.quote === "USD");
    expect(usd.map((r) => [r.date, r.rate])).toEqual([
      ["2026-03-06", "1.0850"],
      ["2026-03-07", "1.0850"],
      ["2026-03-08", "1.0850"],
      ["2026-03-09", "1.0900"],
      ["2026-03-10", "1.0900"],
    ]);
    expect(usd.every((r) => r.base === "EUR")).toBe(true);
    // Published days and carried days are told apart.
    expect(usd.map((r) => r.source)).toEqual([
      "ecb",
      "ecb:carried",
      "ecb:carried",
      "ecb",
      "ecb:carried",
    ]);
  });

  it("carries a rate in from before the range", () => {
    const rows = fillDays(published, "2026-03-08", "2026-03-08");
    expect(rows.find((r) => r.quote === "GBP")?.rate).toBe("0.8500");
  });

  it("stops carrying a currency that hasn't been published for a week", () => {
    const rub = fillDays(published, "2026-03-06", "2026-03-20").filter((r) => r.quote === "RUB");
    expect(rub).toHaveLength(MAX_CARRY_DAYS + 1);
    expect(rub.at(-1)?.date).toBe("2026-03-13");
  });

  it("writes nothing before a currency's first rate", () => {
    expect(fillDays(published, "2026-03-01", "2026-03-05")).toEqual([]);
  });
});
