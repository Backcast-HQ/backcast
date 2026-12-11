import { describe, expect, it } from "vitest";
import {
  brandPages,
  currentBrand,
  matchesBrand,
  switchBrandHref,
  type BrandPageFlags,
} from "../lib/brand-nav.ts";
import { activeHref, isActive } from "../lib/nav.ts";
import { workspaceNav } from "../lib/workspace-nav.ts";

const ON: BrandPageFlags = { reports: true };
const OFF: BrandPageFlags = { reports: false };
const A = { id: "a", name: "Alder Tea", href: "/w/demo/b/a" };
const B = { id: "b", name: "Birch Café", href: "/w/demo/b/b" };
const brands = [A, B];
const labels = (flags: BrandPageFlags) =>
  brandPages(A.href, flags).map((g) => g.map((i) => i.label));

describe("brandPages", () => {
  it("lists a brand's pages in three runs, in order", () => {
    expect(labels(ON)).toEqual([
      ["Overview", "Reports", "Report", "Assistant"],
      ["Efforts", "Engagements"],
      ["Conversions", "Fields", "Connections", "Sharing", "Settings"],
    ]);
    expect(brandPages(A.href, ON)[0]?.[0]).toMatchObject({ href: "/w/demo/b/a", exact: true });
    expect(brandPages(A.href, ON)[1]?.[0]?.href).toBe("/w/demo/b/a/efforts");
  });

  it("leaves out Reports while the report builder is off", () => {
    expect(labels(OFF)).toEqual([
      ["Overview", "Report", "Assistant"],
      ["Efforts", "Engagements"],
      ["Conversions", "Fields", "Connections", "Sharing", "Settings"],
    ]);
  });

  it("lights Report and Reports apart, and a page under one lights its item", () => {
    const items = brandPages(A.href, ON).flat();
    expect(activeHref("/w/demo/b/a/report", items)).toBe("/w/demo/b/a/report");
    expect(activeHref("/w/demo/b/a/reports/r1", items)).toBe("/w/demo/b/a/reports");
    expect(activeHref("/w/demo/b/a/engagements/e1", items)).toBe("/w/demo/b/a/engagements");
    expect(activeHref("/w/demo/b/a", items)).toBe("/w/demo/b/a");
  });
});

describe("currentBrand", () => {
  it("is the brand whose pages the path is on", () => {
    expect(currentBrand("/w/demo/b/a", brands)).toBe(A);
    expect(currentBrand("/w/demo/b/b/efforts", brands)).toBe(B);
    expect(currentBrand("/w/demo/b/a/", brands)).toBe(A);
  });

  it("is none on the workspace's own pages, or a brand it can't open", () => {
    expect(currentBrand("/w/demo", brands)).toBeUndefined();
    expect(currentBrand("/w/demo/health", brands)).toBeUndefined();
    expect(currentBrand("/w/demo/b/ab", brands)).toBeUndefined();
    expect(currentBrand("/w/demo/b/c/efforts", brands)).toBeUndefined();
  });
});

describe("switchBrandHref", () => {
  it("keeps the page the other brand has", () => {
    for (const sub of ["/efforts", "/report", "/fields", "/settings", "/conversions"]) {
      expect(switchBrandHref(`/w/demo/b/a${sub}`, A, B, ON)).toBe(`/w/demo/b/b${sub}`);
    }
    expect(switchBrandHref("/w/demo/b/a", A, B, ON)).toBe("/w/demo/b/b");
  });

  it("goes to the list for a page of one item the other brand doesn't have", () => {
    expect(switchBrandHref("/w/demo/b/a/engagements/e1", A, B, ON)).toBe("/w/demo/b/b/engagements");
    expect(switchBrandHref("/w/demo/b/a/reports/r1?tab=x", A, B, ON)).toBe("/w/demo/b/b/reports");
    expect(switchBrandHref("/w/demo/b/a/connections/new/l1", A, B, ON)).toBe(
      "/w/demo/b/b/connections",
    );
  });

  it("goes to the Overview from a page that isn't in the menu, or is behind an off flag", () => {
    expect(switchBrandHref("/w/demo/b/a/sharing", A, B, OFF)).toBe("/w/demo/b/b/sharing");
    expect(switchBrandHref("/w/demo/b/a/reports", A, B, OFF)).toBe("/w/demo/b/b");
    expect(switchBrandHref("/w/demo/b/a/unknown", A, B, ON)).toBe("/w/demo/b/b");
  });

  it("opens the Overview with no brand open", () => {
    expect(switchBrandHref("/w/demo/health", undefined, B, ON)).toBe("/w/demo/b/b");
  });

  it("works on a workspace's own host, where brands are at /b/<id>", () => {
    const a = { ...A, href: "/b/a" };
    const b = { ...B, href: "/b/b" };
    expect(switchBrandHref("/b/a/efforts", a, b, ON)).toBe("/b/b/efforts");
  });
});

describe("matchesBrand", () => {
  it("matches any part of the name, in any case, with or without accents", () => {
    expect(matchesBrand(B, "")).toBe(true);
    expect(matchesBrand(B, "  ")).toBe(true);
    expect(matchesBrand(B, "birch")).toBe(true);
    expect(matchesBrand(B, "cafe")).toBe(true);
    expect(matchesBrand(B, "CAFÉ")).toBe(true);
    expect(matchesBrand(B, "tea")).toBe(false);
  });
});

describe("the Brands item", () => {
  it("isn't lit on a brand's pages, where the brand's section is", () => {
    const [brandsItem] = workspaceNav("demo");
    if (!brandsItem) throw new Error("no Brands item");
    expect(isActive("/w/demo", brandsItem)).toBe(true);
    expect(isActive("/w/demo/brands/new", brandsItem)).toBe(true);
    expect(isActive("/w/demo/b/a", brandsItem)).toBe(false);
    expect(isActive("/w/demo/b/a/efforts", brandsItem)).toBe(false);
    expect(activeHref("/w/demo/b/a/efforts", workspaceNav("demo"))).toBeUndefined();
  });
});
