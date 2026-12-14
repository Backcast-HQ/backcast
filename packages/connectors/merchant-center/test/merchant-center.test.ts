import { describe, expect, it } from "vitest";
import {
  addDecimal,
  chunks,
  classifyGoogleError,
  merchantQuery,
  numberToDecimal,
  productRows,
  reportPage,
  totalsRows,
} from "../src/index.ts";

const day = { year: 2026, month: 12, day: 1 };
const page = (...results: unknown[]) => reportPage.parse({ results });
const row = (over: Record<string, unknown>) => ({
  productPerformanceView: {
    date: day,
    marketingMethod: "ORGANIC",
    customerCountryCode: "US",
    ...over,
  },
});

describe("merchantQuery", () => {
  it("asks only for additive measures, never Google's ratios", () => {
    const q = merchantQuery("totals", "2026-11-01", "2026-11-30");
    expect(q).toBe(
      "SELECT date, marketing_method, customer_country_code, clicks, impressions, conversions, conversion_value FROM product_performance_view WHERE date BETWEEN '2026-11-01' AND '2026-11-30'",
    );
    expect(merchantQuery("products", "2026-11-01", "2026-11-01")).toMatch(
      /offer_id, title, brand, category_l1.*custom_label4, clicks/,
    );
    expect(merchantQuery("products", "2026-11-01", "2026-11-01")).not.toMatch(/rate/);
  });
});

describe("chunks", () => {
  it("splits a window into months, the last one short", () => {
    expect(chunks({ from: "2026-01-01", to: "2026-03-05" })).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
    expect(chunks({ from: "2026-01-01", to: "2026-01-01" })).toEqual([
      { from: "2026-01-01", to: "2026-01-01" },
    ]);
  });
});

describe("exact numbers", () => {
  it("reads a double's own digits, never float arithmetic", () => {
    expect(numberToDecimal(0.1)).toBe("0.1");
    expect(numberToDecimal(1.25)).toBe("1.25");
    expect(numberToDecimal(3)).toBe("3");
    expect(numberToDecimal(1e-7)).toBe("0.0000001");
    expect(numberToDecimal(2.5e21)).toBe("2500000000000000000000");
  });

  it("adds decimals exactly", () => {
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
    expect(addDecimal("1.25", "3")).toBe("4.25");
    expect(addDecimal("0", "0")).toBe("0");
    expect(addDecimal("999.999999", "0.000001")).toBe("1000");
  });
});

describe("totalsRows", () => {
  it("converts micros exactly and keeps the currency Google names", () => {
    expect(
      totalsRows([
        page(
          row({
            clicks: "9007199254740991",
            impressions: 12,
            conversions: 0.3,
            conversionValue: { amountMicros: "1234567891", currencyCode: "EUR" },
          }),
        ),
      ]),
    ).toEqual([
      {
        date: "2026-12-01",
        marketingMethod: "ORGANIC",
        customerCountry: "US",
        clicks: 9007199254740991,
        impressions: 12,
        conversions: "0.3",
        conversionValue: "1234.567891",
        currency: "EUR",
        currencyKey: "EUR",
      },
    ]);
  });

  it("adds rows that share a key, and keeps two currencies as two rows", () => {
    const eur = { amountMicros: "1000000", currencyCode: "EUR" };
    expect(
      totalsRows([
        page(row({ clicks: "1", conversions: 0.1, conversionValue: eur })),
        page(row({ clicks: "2", conversions: 0.2, conversionValue: eur })),
      ]),
    ).toEqual([
      expect.objectContaining({
        clicks: 3,
        conversions: "0.3",
        conversionValue: "2",
        currency: "EUR",
      }),
    ]);
    expect(
      totalsRows([
        page(
          row({ clicks: "1", conversionValue: eur }),
          row({ clicks: "2", conversionValue: { amountMicros: "1", currencyCode: "USD" } }),
        ),
      ]),
    ).toEqual([
      expect.objectContaining({ clicks: 1, conversionValue: "1", currency: "EUR" }),
      expect.objectContaining({ clicks: 2, conversionValue: "0.000001", currency: "USD" }),
    ]);
  });

  it("reads a free listing's missing value as 0, and a Shopping row's as not reported", () => {
    const [organic, ads] = totalsRows([
      page(row({ clicks: "4" }), row({ marketingMethod: "ADS", clicks: "5" })),
    ]);
    expect(organic).toMatchObject({
      conversions: "0",
      conversionValue: "0",
      currency: null,
      currencyKey: "",
    });
    expect(ads).toMatchObject({ conversions: null, conversionValue: null, currency: null });
    expect(
      totalsRows([
        page(row({ customerCountryCode: "DE", conversionValue: { currencyCode: "EUR" } })),
      ])[0],
    ).toMatchObject({ conversionValue: "0", currency: "EUR" });
  });

  it("refuses a value with no currency rather than guess one", () => {
    expect(() => totalsRows([page(row({ conversionValue: { amountMicros: "5" } }))])).toThrow(
      /no currency/,
    );
  });

  it("refuses a malformed page loudly instead of dropping the row", () => {
    expect(() => page(row({ date: undefined }))).toThrow();
    expect(() => page(row({ clicks: "1.5" }))).toThrow();
    expect(() => page(row({ clicks: "9007199254740993" }))).toThrow();
  });
});

describe("productRows", () => {
  it("needs an offer id, and keeps blank attributes as null", () => {
    expect(() => productRows([page(row({ clicks: "1" }))])).toThrow(/no offer id/);
    const [r] = productRows([
      page(row({ offerId: "sku-1", title: "Mug", brand: "", clicks: "1" })),
    ]);
    expect(r).toMatchObject({ offerId: "sku-1", title: "Mug", brand: null, categoryL1: null });
  });
});

describe("classifyGoogleError", () => {
  it("tells an unregistered project apart from a bad login", () => {
    const body = JSON.stringify({
      error: {
        code: 401,
        status: "UNAUTHENTICATED",
        message: "GCP project with id p and number 1 is not registered with the merchant account.",
      },
    });
    const error = classifyGoogleError(401, body, "Merchant Center report");
    expect(error.name).toBe("UnregisteredProjectError");
    expect(error.message).toContain("developers.google.com/merchant/api/guides/quickstart");
    expect(classifyGoogleError(401, "{}", "x").name).toBe("ReauthRequiredError");
    expect(classifyGoogleError(429, "{}", "x", "30").name).toBe("RateLimitedError");
    expect(classifyGoogleError(503, "{}", "x").name).toBe("TransientError");
  });
});
