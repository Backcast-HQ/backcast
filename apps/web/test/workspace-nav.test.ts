import { describe, expect, it } from "vitest";
import { activeHref } from "../lib/nav.ts";
import { settingsHome, settingsNav, workspaceNav } from "../lib/workspace-nav.ts";

describe("the workspace's menu", () => {
  it("is Brands, Health and Settings", () => {
    expect(workspaceNav("acme").map((i) => [i.label, i.href])).toEqual([
      ["Brands", "/w/acme"],
      ["Health", "/w/acme/health"],
      ["Settings", "/w/acme/settings/members"],
    ]);
  });

  it("lights Settings on every settings page, and nothing else there", () => {
    for (const { href } of settingsNav("acme")) {
      expect(activeHref(href, workspaceNav("acme"))).toBe("/w/acme/settings/members");
    }
  });
});

describe("the Settings tabs", () => {
  it("hold the pages that were in the menu, at their old addresses", () => {
    expect(settingsNav("acme").map((i) => [i.label, i.href])).toEqual([
      ["Members", "/w/acme/settings/members"],
      ["Integrations", "/w/acme/settings/integrations"],
      ["API keys", "/w/acme/settings/api-keys"],
      ["MCP", "/w/acme/settings/mcp"],
      ["AI", "/w/acme/settings/ai"],
      ["Notifications", "/w/acme/settings/notifications"],
    ]);
  });

  it("light the page open", () => {
    expect(activeHref("/w/acme/settings/api-keys", settingsNav("acme"))).toBe(
      "/w/acme/settings/api-keys",
    );
  });

  it("open on Members", () => {
    expect(settingsHome("acme")).toBe("/w/acme/settings/members");
  });
});

describe("a host's links", () => {
  it("show their icon, or the usual one without", () => {
    const nav = workspaceNav("acme", [
      { label: "Docs", href: "https://host.example/docs", icon: "docs" },
      { label: "Mail", href: "/mail", icon: "mail" },
      { label: "Plain", href: "/plain" },
    ]);
    expect(nav.filter((i) => i.host).map((i) => [i.label, i.icon])).toEqual([
      ["Docs", "book"],
      ["Mail", "mail"],
      ["Plain", "settings"],
    ]);
  });
});
