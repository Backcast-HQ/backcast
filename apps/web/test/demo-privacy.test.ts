import * as core from "@backcast/core";
import { openApiDocument } from "@backcast/core";
import { DEMO_WORKSPACE } from "@backcast/demo/workspace";
import type { MembershipRole } from "@backcast/db";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEMO_MEMBER, hidesPeople, personName, visibleMembers } from "../lib/demo-privacy.ts";

const OTHER = "6f0c1b9e-0000-4000-8000-000000000001";

describe("who the demo hides people from", () => {
  it("hides them from a member of the demo, and no one else", () => {
    expect(hidesPeople(DEMO_WORKSPACE.id, "member")).toBe(true);
    expect(hidesPeople(DEMO_WORKSPACE.id, "admin")).toBe(false);
    expect(hidesPeople(DEMO_WORKSPACE.id, "owner")).toBe(false);
    expect(hidesPeople(OTHER, "member")).toBe(false);
    // A role added later hides people too, until someone decides otherwise.
    expect(hidesPeople(DEMO_WORKSPACE.id, "viewer" as MembershipRole)).toBe(true);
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

// Every property name anywhere in a JSON Schema or OpenAPI document.
function keys(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keys(v, into);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "properties" && v && typeof v === "object") {
        for (const name of Object.keys(v)) into.add(name);
      }
      keys(v, into);
    }
  }
  return into;
}

// Every MCP tool's input and output, as the JSON Schema a client sees.
const MCP_SCHEMAS = Object.entries(core)
  .filter(([name]) => /(Input|Output)$|^Query(Request|Response)$/.test(name))
  .map(([, schema]) =>
    z.toJSONSchema(schema as z.ZodType, { io: "input", unrepresentable: "any" }),
  );

const PERSON =
  /^(e-?mail|members?|users?|people|(user|member|author|owner)_?name|(created|updated|saved|published)_?by)$/i;

describe("the API and the MCP tools", () => {
  it("have no path that lists a workspace's members", () => {
    const doc = openApiDocument() as { paths: Record<string, unknown> };
    for (const path of Object.keys(doc.paths)) {
      expect(path).not.toMatch(/member|user|people|team/i);
    }
  });

  it("return no field that names a person", () => {
    const names = [...keys(openApiDocument()), ...keys(MCP_SCHEMAS)];
    // The walk finds the fields there are, so an empty list below means something.
    expect(MCP_SCHEMAS.length).toBeGreaterThan(0);
    expect(names).toContain("brand_id");
    expect(names.filter((n) => PERSON.test(n))).toEqual([]);
  });
});
