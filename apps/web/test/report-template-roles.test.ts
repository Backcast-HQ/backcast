import { describe, expect, it } from "vitest";
import {
  canDeleteAnyReport,
  canDeleteReport,
  canDetachReports,
  canManageTemplates,
  canPublishReports,
} from "../lib/report-template-roles.ts";

describe("canDetachReports", () => {
  it("lets owners and admins detach a report from its template, not members", () => {
    expect(canDetachReports("owner")).toBe(true);
    expect(canDetachReports("admin")).toBe(true);
    expect(canDetachReports("member")).toBe(false);
  });
});

describe("canManageTemplates", () => {
  it("lets owners and admins save, edit and delete templates, not members", () => {
    expect(canManageTemplates("owner")).toBe(true);
    expect(canManageTemplates("admin")).toBe(true);
    expect(canManageTemplates("member")).toBe(false);
  });
});

describe("canPublishReports", () => {
  it("lets owners and admins publish, not members", () => {
    expect(canPublishReports("owner")).toBe(true);
    expect(canPublishReports("admin")).toBe(true);
    expect(canPublishReports("member")).toBe(false);
  });
});

describe("canDeleteReport", () => {
  const me = "me";
  const draft = { createdBy: me, publishedVersion: null, dashboard: false };

  it("lets owners and admins delete any report but the Dashboard", () => {
    for (const role of ["owner", "admin"] as const) {
      expect(canDeleteAnyReport(role)).toBe(true);
      expect(canDeleteReport(role, me, { ...draft, createdBy: "them", publishedVersion: 3 })).toBe(
        true,
      );
      expect(canDeleteReport(role, me, { ...draft, dashboard: true })).toBe(false);
    }
  });

  it("lets a member delete only a report they made that was never published", () => {
    expect(canDeleteAnyReport("member")).toBe(false);
    expect(canDeleteReport("member", me, draft)).toBe(true);
    expect(canDeleteReport("member", me, { ...draft, publishedVersion: 1 })).toBe(false);
    expect(canDeleteReport("member", me, { ...draft, createdBy: "them" })).toBe(false);
    expect(canDeleteReport("member", me, { ...draft, createdBy: null })).toBe(false);
  });
});
