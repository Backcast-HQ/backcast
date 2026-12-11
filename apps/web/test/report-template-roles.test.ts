import { describe, expect, it } from "vitest";
import { canDetachReports, canManageTemplates } from "../lib/report-template-roles.ts";

describe("canDetachReports", () => {
  it("lets owners and admins detach a report from its template, not members", () => {
    expect(canDetachReports("owner")).toBe(true);
    expect(canDetachReports("admin")).toBe(true);
    expect(canDetachReports("member")).toBe(false);
  });
});

describe("canManageTemplates", () => {
  it("lets owners and admins edit and delete templates, not members", () => {
    expect(canManageTemplates("owner")).toBe(true);
    expect(canManageTemplates("admin")).toBe(true);
    expect(canManageTemplates("member")).toBe(false);
  });
});
