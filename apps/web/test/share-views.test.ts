import { describe, expect, it } from "vitest";
import {
  expiryFor,
  readerControls,
  readShareView,
  shareViewFor,
  VIEW_CONTROLS,
} from "../lib/share-views.ts";

const brand = "6f1c3c2e-1b7a-4c9a-9f43-2d0f6a1e5b10";

describe("readShareView", () => {
  it("reads each kind's controls", () => {
    expect(
      readShareView({ kind: "brand_report", id: brand, controls: { month: "latest" } }),
    ).toEqual({ kind: "brand_report", brandId: brand, controls: { month: "latest" } });
    expect(
      readShareView({ kind: "brand_report", id: brand, controls: { month: "2026-11" } }),
    ).toMatchObject({ controls: { month: "2026-11" } });
    const overview = { range: "last-28", compare: "none", metric: "revenue" };
    expect(readShareView({ kind: "brand_overview", id: brand, controls: overview })).toEqual({
      kind: "brand_overview",
      brandId: brand,
      controls: overview,
    });
  });

  it("refuses controls a kind doesn't take, internal targets above all", () => {
    for (const controls of [
      { month: "latest", internal: true },
      { month: "latest", internal: "1" },
      { month: "2026-13" },
      { month: "Nov" },
      {},
    ]) {
      expect(
        readShareView({ kind: "brand_report", id: brand, controls }),
        JSON.stringify(controls),
      ).toBeNull();
    }
    for (const controls of [
      { range: "last-28", compare: "none", metric: null, internal: true },
      { range: "forever", compare: "none", metric: null },
      { range: "last-28", compare: "none", metric: "not_a_metric" },
      { range: "last-28", compare: "none" },
    ]) {
      expect(
        readShareView({ kind: "brand_overview", id: brand, controls }),
        JSON.stringify(controls),
      ).toBeNull();
    }
    expect(readShareView({ kind: "saved_report" as never, id: brand, controls: {} })).toBeNull();
  });

  it("stores a view back as plain JSON", () => {
    expect(
      shareViewFor({ kind: "brand_report", brandId: brand, controls: { month: "latest" } }),
    ).toEqual({ kind: "brand_report", id: brand, controls: { month: "latest" } });
  });
});

describe("readerControls", () => {
  const report = { kind: "brand_report", brandId: brand, controls: { month: "latest" } } as const;
  const overview = {
    kind: "brand_overview",
    brandId: brand,
    controls: { range: "last-month", compare: "previous_period", metric: "revenue" },
  } as const;

  it("takes only interactive controls, each with a value its schema accepts", () => {
    expect(readerControls(report, { month: "2026-10" })).toEqual({ month: "2026-10" });
    expect(readerControls(report, { month: ["2026-09", "2026-10"] })).toEqual({ month: "2026-09" });
    expect(
      readerControls(overview, { range: "last-7", compare: "none", metric: "orders" }),
    ).toEqual({ range: "last-7", compare: "none" });
  });

  it("ignores everything else a reader sends", () => {
    expect(readerControls(report, { month: "latest" })).toEqual({});
    expect(readerControls(report, { month: "2026-13", internal: "1", brand: "x" })).toEqual({});
    expect(
      readerControls(overview, {
        range: "forever",
        compare: "x",
        internal: "1",
        reader: "internal",
      }),
    ).toEqual({});
    expect(readerControls(overview, { toString: "x", __proto__: "x" } as never)).toEqual({});
  });

  it("defines a schema for every control a link saves", () => {
    expect(Object.keys(VIEW_CONTROLS.brand_report)).toEqual(Object.keys(report.controls));
    expect(Object.keys(VIEW_CONTROLS.brand_overview).sort()).toEqual(
      Object.keys(overview.controls).sort(),
    );
  });
});

describe("expiryFor", () => {
  it("ends at the next midnight in the brand's zone", () => {
    expect(expiryFor("2026-12-10", "UTC")?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(expiryFor("2026-12-10", "America/Denver")?.toISOString()).toBe(
      "2026-12-11T07:00:00.000Z",
    );
    expect(expiryFor("2026-07-10", "America/Denver")?.toISOString()).toBe(
      "2026-07-11T06:00:00.000Z",
    );
    expect(expiryFor("2026-12-10", "Asia/Kolkata")?.toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(expiryFor("2026-12-31", "Pacific/Auckland")?.toISOString()).toBe(
      "2026-12-31T11:00:00.000Z",
    );
  });

  it("handles a day whose clocks change overnight", () => {
    // Clocks go forward at 2am on March 8 in Denver: midnight is still at -7.
    expect(expiryFor("2026-03-07", "America/Denver")?.toISOString()).toBe(
      "2026-03-08T07:00:00.000Z",
    );
    // Clocks go back on November 1: the 1st's midnight is at -6, the 2nd's at -7.
    expect(expiryFor("2026-10-31", "America/Denver")?.toISOString()).toBe(
      "2026-11-01T06:00:00.000Z",
    );
    expect(expiryFor("2026-11-01", "America/Denver")?.toISOString()).toBe(
      "2026-11-02T07:00:00.000Z",
    );
  });

  it("starts the next day at once where clocks jump at midnight", () => {
    // Santiago and Havana skip from 00:00 to 01:00: the day ends at the first instant of the next.
    expect(expiryFor("2026-09-05", "America/Santiago")?.toISOString()).toBe(
      "2026-09-06T04:00:00.000Z",
    );
    expect(expiryFor("2026-03-07", "America/Havana")?.toISOString()).toBe(
      "2026-03-08T05:00:00.000Z",
    );
  });

  it("refuses something that isn't a day", () => {
    for (const bad of ["", "2026-02-30", "2026-13-01", "12/10/2026", "2026-12-10T00:00"]) {
      expect(expiryFor(bad, "UTC"), bad).toBeNull();
    }
  });
});
