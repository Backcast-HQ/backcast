import { describe, expect, it } from "vitest";
import {
  campaignCount,
  canManageGoals,
  effortCount,
  formatSpan,
  parseEffortView,
  sentence,
} from "../lib/goals.ts";

const ENGAGEMENT = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de0aa";

describe("canManageGoals", () => {
  it("lets owners and admins change goals, and members only look", () => {
    expect(canManageGoals("owner")).toBe(true);
    expect(canManageGoals("admin")).toBe(true);
    expect(canManageGoals("member")).toBe(false);
  });
});

describe("parseEffortView", () => {
  it("leaves the scope to the page when the URL doesn't name one", () => {
    expect(parseEffortView({})).toEqual({
      scope: null,
      channel: null,
      status: "active",
      from: null,
      to: null,
    });
  });

  it("reads unassigned, all, or one engagement", () => {
    expect(parseEffortView({ engagement: "unassigned" }).scope).toBe("unassigned");
    expect(parseEffortView({ engagement: "all" }).scope).toBe("all");
    expect(parseEffortView({ engagement: ENGAGEMENT }).scope).toEqual({ engagementId: ENGAGEMENT });
    expect(parseEffortView({ engagement: "'; drop table efforts" }).scope).toBeNull();
  });

  it("keeps only known channels and statuses, and real days", () => {
    const v = parseEffortView({ channel: "fax", status: "gone", from: "2026-02-30", to: "soon" });
    expect(v).toMatchObject({ channel: null, status: "active", from: null, to: null });
    expect(parseEffortView({ channel: "email", status: "archived" })).toMatchObject({
      channel: "email",
      status: "archived",
    });
  });

  it("turns a backwards range round", () => {
    expect(parseEffortView({ from: "2026-03-31", to: "2026-03-01" })).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-31",
    });
  });
});

describe("wording", () => {
  it("says an effort's dates in words", () => {
    expect(formatSpan("2026-03-03", "2026-03-09", "en-US")).toMatch(/^Mar 3\s–\s9, 2026$/);
    expect(formatSpan("2026-03-03", null, "en-US")).toBe("From Mar 3, 2026");
    expect(formatSpan(null, "2026-03-09", "en-US")).toBe("Until Mar 9, 2026");
    expect(formatSpan(null, null, "en-US")).toBe("No dates");
  });

  it("counts campaigns and efforts", () => {
    expect(campaignCount(0)).toBe("0 campaigns");
    expect(campaignCount(1)).toBe("1 campaign");
    expect(effortCount(1)).toBe("1 effort");
    expect(effortCount(2)).toBe("2 efforts");
  });

  it("makes a helper's message a sentence", () => {
    expect(sentence("the end date is before the start date")).toBe(
      "The end date is before the start date.",
    );
    expect(sentence("Done.")).toBe("Done.");
  });
});
