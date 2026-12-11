import { openApiDocument } from "@backcast/core";
import { DEMO_WORKSPACE } from "@backcast/demo/workspace";
import { describe, expect, it } from "vitest";
import { DEMO_MEMBER, hidesPeople, personName, visibleMembers } from "../lib/demo-privacy.ts";

const OTHER = "6f0c1b9e-0000-4000-8000-000000000001";

describe("who the demo hides people from", () => {
  it("hides them from a member of the demo, and no one else", () => {
    expect(hidesPeople(DEMO_WORKSPACE.id, "member")).toBe(true);
    expect(hidesPeople(DEMO_WORKSPACE.id, "admin")).toBe(false);
    expect(hidesPeople(DEMO_WORKSPACE.id, "owner")).toBe(false);
    expect(hidesPeople(OTHER, "member")).toBe(false);
  });
});

describe("the Members page", () => {
  const members = [
    { userId: "a", email: "a@example.com" },
    { userId: "me", email: "me@example.com" },
    { userId: "b", email: "b@example.com" },
  ];

  it("lists only the reader's own row when people are hidden", () => {
    expect(visibleMembers(members, "me", true)).toEqual([
      { userId: "me", email: "me@example.com" },
    ]);
  });

  it("lists everyone otherwise", () => {
    expect(visibleMembers(members, "me", false)).toEqual(members);
  });
});

describe("who saved a report, a template or a history entry, and who saved over a draft", () => {
  it("says Demo member in place of a name when people are hidden", () => {
    expect(personName("Pat Example", true)).toBe(DEMO_MEMBER);
    expect(personName("pat@example.com", true)).toBe(DEMO_MEMBER);
  });

  it("keeps the name otherwise, and no name stays no name", () => {
    expect(personName("Pat Example", false)).toBe("Pat Example");
    expect(personName(null, true)).toBeNull();
  });
});

describe("the API", () => {
  it("has no path that lists a workspace's members, and returns no one's email", () => {
    const doc = openApiDocument() as { paths: Record<string, unknown> };
    for (const path of Object.keys(doc.paths)) {
      expect(path).not.toMatch(/member|user|people|team/i);
    }
    expect(JSON.stringify(doc)).not.toMatch(/"email"/);
  });
});
