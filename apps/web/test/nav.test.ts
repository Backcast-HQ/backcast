import { describe, expect, it } from "vitest";
import { activeHref, isActive } from "../lib/nav.ts";

describe("activeHref", () => {
  const items = [
    { href: "/w/demo", label: "Brands", icon: "brands" },
    { href: "/w/demo/settings/api-keys", label: "API keys", icon: "code" },
  ] as const;

  it("picks the most specific item a page is under", () => {
    expect(activeHref("/w/demo/settings/api-keys", items)).toBe("/w/demo/settings/api-keys");
    expect(activeHref("/w/demo/b/1", items)).toBe("/w/demo");
    expect(activeHref("/w/demo", items)).toBe("/w/demo");
  });

  it("picks nothing on a page under no item", () => {
    expect(activeHref("/w/other", items)).toBeUndefined();
  });
});

describe("isActive", () => {
  it("matches the page itself, with or without a trailing slash", () => {
    expect(isActive("/w/demo", { href: "/w/demo" })).toBe(true);
    expect(isActive("/w/demo/", { href: "/w/demo" })).toBe(true);
  });

  it("matches pages under it unless exact", () => {
    expect(isActive("/w/demo/b/1", { href: "/w/demo" })).toBe(true);
    expect(isActive("/w/demo/b/1", { href: "/w/demo", exact: true })).toBe(false);
  });

  it("doesn't match a sibling that shares a prefix", () => {
    expect(isActive("/w/demo-2", { href: "/w/demo" })).toBe(false);
  });

  it("matches the root only on the root", () => {
    expect(isActive("/", { href: "/" })).toBe(true);
    expect(isActive("/w/demo", { href: "/" })).toBe(false);
  });

  it("matches pages under a root item, where a nearer item doesn't", () => {
    const items = [
      { href: "/", label: "Brands", icon: "brands", root: true },
      { href: "/settings/members", label: "Members", icon: "members" },
    ] as const;
    expect(isActive("/b/1/report", items[0])).toBe(true);
    expect(activeHref("/b/1/report", items)).toBe("/");
    expect(activeHref("/settings/members", items)).toBe("/settings/members");
  });
});
