import { describe, expect, it } from "vitest";
import { canManageTemplates } from "../lib/report-template-roles.ts";

describe("canManageTemplates", () => {
  it("lets owners and admins edit and delete templates, not members", () => {
    expect(canManageTemplates("owner")).toBe(true);
    expect(canManageTemplates("admin")).toBe(true);
    expect(canManageTemplates("member")).toBe(false);
  });
});
