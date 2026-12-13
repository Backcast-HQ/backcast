// The page the assistant is asked from (ADR 0024, amended), read from its address the way the
// page itself reads it.
import { describe, expect, it } from "vitest";
import { readPage } from "../lib/assistant/page-context.ts";

const brand = "0f5b3c1e-8a7d-4b2c-9e1f-2a3b4c5d6e7f";
const report = "11111111-2222-4333-8444-555555555555";

describe("readPage", () => {
  it("passes the Overview's Dashboard picks on, on either kind of address", () => {
    const c = JSON.stringify({ range: "last_7_days" });
    expect(readPage(`/w/acme/b/${brand}?c=${encodeURIComponent(c)}`, brand)).toEqual({
      name: "Overview",
      dashboard: { picks: c },
    });
    // On a workspace's own host the path starts at /b; no picks are the Dashboard's defaults.
    expect(readPage(`/b/${brand}`, brand)).toEqual({ name: "Overview", dashboard: {} });
  });

  it("names a saved report by id, for the caller to look up", () => {
    expect(readPage(`/b/${brand}/reports/${report}?tab=x`, brand)).toEqual({
      name: "Saved report",
      reportId: report,
    });
    expect(readPage(`/b/${brand}/reports`, brand)).toEqual({ name: "Reports" });
  });

  it("reads the efforts' active range only when both ends are set", () => {
    expect(readPage(`/b/${brand}/efforts?from=2026-11-01&to=2026-11-30`, brand)).toEqual({
      name: "Efforts",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(readPage(`/b/${brand}/efforts?from=2026-11-01`, brand)).toEqual({
      name: "Efforts",
    });
  });

  it("names the brand's other pages, with no period", () => {
    expect(readPage(`/b/${brand}/engagements/${report}`, brand)).toEqual({
      name: "Engagements",
    });
    expect(readPage(`/b/${brand}/settings`, brand)).toEqual({ name: "Settings" });
  });

  it("claims no page that isn't one of this brand's", () => {
    const other = "99999999-2222-4333-8444-555555555555";
    expect(readPage(`/b/${other}`, brand)).toBeNull();
    expect(readPage("/w/acme/settings/ai", brand)).toBeNull();
    expect(readPage(`/b/${brand}/nowhere`, brand)).toBeNull();
    // The old monthly report address redirects to Reports; it isn't a page of its own.
    expect(readPage(`/b/${brand}/report?month=2026-10`, brand)).toBeNull();
    expect(readPage("https://elsewhere.example/%E0%A4%A", brand)).toBeNull();
  });
});
