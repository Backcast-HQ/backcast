// The words and checks of deleting a workspace (ADR 0039) that need no database.
import { describe, expect, it } from "vitest";
import { confirmsSlug, deletionDate, deletionSummary } from "../lib/workspace-deletion-copy.ts";
import { settingsNav } from "../lib/workspace-nav.ts";

describe("confirmsSlug", () => {
  it("takes the workspace's address, ignoring case and surrounding space", () => {
    expect(confirmsSlug("acme", "acme")).toBe(true);
    expect(confirmsSlug("  ACME ", "acme")).toBe(true);
    expect(confirmsSlug("acm", "acme")).toBe(false);
    expect(confirmsSlug("Acme Inc", "acme")).toBe(false);
    expect(confirmsSlug("", "acme")).toBe(false);
  });
});

describe("deletionDate", () => {
  it("says the date and time in UTC, the same everywhere", () => {
    expect(deletionDate(new Date("2026-12-20T10:00:00Z"))).toBe(
      "December 20, 2026 at 10:00 AM UTC",
    );
  });
});

describe("settingsNav", () => {
  it("shows the Workspace tab, where deleting is, to owners only", () => {
    const labels = (role?: "owner" | "admin" | "member") =>
      settingsNav("acme", role).map((i) => i.label);
    expect(labels("owner")).toContain("Workspace");
    expect(labels("admin")).not.toContain("Workspace");
    expect(labels("member")).not.toContain("Workspace");
    expect(labels()).not.toContain("Workspace");
  });
});

describe("deletionSummary", () => {
  it("names the brands and the people, in the singular and the plural", () => {
    expect(deletionSummary(0, 1)).toMatch(
      /^This deletes the workspace and everything in it: .* The one person in it loses access, /,
    );
    expect(deletionSummary(1, 2)).toMatch(
      /^This deletes the workspace's 1 brand and everything in it: .* The 2 people in it lose access, /,
    );
    expect(deletionSummary(3, 3)).toMatch(
      /^This deletes the workspace's 3 brands and everything in them: .* The 3 people in it lose access, /,
    );
    expect(deletionSummary(0, 1)).not.toMatch(/\b0 brands|1 person|1 people/);
  });
});
