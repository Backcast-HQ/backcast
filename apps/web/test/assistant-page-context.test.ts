// The page the assistant is asked from (ADR 0024, amended), read from its address the way the
// page itself reads it.
import { describe, expect, it } from "vitest";
import { readPage } from "../lib/assistant/page-context.ts";

const brand = "0f5b3c1e-8a7d-4b2c-9e1f-2a3b4c5d6e7f";
const report = "11111111-2222-4333-8444-555555555555";
const today = "2026-12-11";

describe("readPage", () => {
  it("reads the Overview's range as complete days, on either kind of address", () => {
    expect(readPage(`/w/acme/b/${brand}?range=last-7`, brand, today)).toEqual({
      name: "Overview",
      from: "2026-12-04",
      to: "2026-12-10",
    });
    // On a workspace's own host the path starts at /b; no range is the default, last month.
    expect(readPage(`/b/${brand}`, brand, today)).toEqual({
      name: "Overview",
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("reads the monthly report's month, and the last complete one by default", () => {
    expect(readPage(`/b/${brand}/report?month=2026-10`, brand, today)).toEqual({
      name: "Monthly report",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(readPage(`/b/${brand}/report`, brand, today)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("names a saved report by id, for the caller to look up", () => {
    expect(readPage(`/b/${brand}/reports/${report}?tab=x`, brand, today)).toEqual({
      name: "Saved report",
      reportId: report,
    });
    expect(readPage(`/b/${brand}/reports`, brand, today)).toEqual({ name: "Reports" });
  });

  it("reads the efforts' active range only when both ends are set", () => {
    expect(readPage(`/b/${brand}/efforts?from=2026-11-01&to=2026-11-30`, brand, today)).toEqual({
      name: "Efforts",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(readPage(`/b/${brand}/efforts?from=2026-11-01`, brand, today)).toEqual({
      name: "Efforts",
    });
  });

  it("names the brand's other pages, with no period", () => {
    expect(readPage(`/b/${brand}/engagements/${report}`, brand, today)).toEqual({
      name: "Engagements",
    });
    expect(readPage(`/b/${brand}/settings`, brand, today)).toEqual({ name: "Settings" });
  });

  it("claims no page that isn't one of this brand's", () => {
    const other = "99999999-2222-4333-8444-555555555555";
    expect(readPage(`/b/${other}`, brand, today)).toBeNull();
    expect(readPage("/w/acme/settings/ai", brand, today)).toBeNull();
    expect(readPage(`/b/${brand}/nowhere`, brand, today)).toBeNull();
    expect(readPage("https://elsewhere.example/%E0%A4%A", brand, today)).toBeNull();
  });
});
