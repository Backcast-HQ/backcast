import { describe, expect, it } from "vitest";
import { safeHref, safeLink, safeLinks } from "../lib/host-links.ts";

describe("safeHref", () => {
  it("keeps paths on this host and http(s) URLs", () => {
    expect(safeHref("/billing")).toBe("/billing");
    expect(safeHref("/w/acme?tab=1#x")).toBe("/w/acme?tab=1#x");
    expect(safeHref("https://app.example.com/billing/acme")).toBe(
      "https://app.example.com/billing/acme",
    );
    expect(safeHref("http://localhost:3000/x")).toBe("http://localhost:3000/x");
  });

  it("drops scripts, other schemes, other hosts by protocol-relative paths and junk", () => {
    for (const href of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,hi",
      "mailto:a@example.com",
      "//evil.example/",
      "/\\evil.example/",
      "/\t/evil.example/",
      " /billing",
      "billing",
      "",
      "https://",
      42,
      null,
    ]) {
      expect(safeHref(href), String(href)).toBeNull();
    }
  });
});

describe("safeLink", () => {
  it("needs a label to show", () => {
    expect(safeLink({ label: "  Account  ", href: "/a" })).toEqual({
      label: "Account",
      href: "/a",
    });
    expect(safeLink({ label: "   ", href: "/a" })).toBeNull();
    expect(safeLink({ href: "/a" })).toBeNull();
    expect(safeLink(undefined)).toBeNull();
    expect(safeLink("/a")).toBeNull();
  });

  it("keeps a long label short", () => {
    expect(safeLink({ label: "x".repeat(200), href: "/a" })?.label).toHaveLength(80);
  });
});

describe("safeLinks", () => {
  it("keeps the safe links in order and drops the rest", () => {
    expect(
      safeLinks([
        { label: "One", href: "/1" },
        { label: "Bad", href: "javascript:void 0" },
        { label: "Two", href: "https://example.com/2" },
      ]),
    ).toEqual([
      { label: "One", href: "/1" },
      { label: "Two", href: "https://example.com/2" },
    ]);
    expect(safeLinks("not a list")).toEqual([]);
  });
});
