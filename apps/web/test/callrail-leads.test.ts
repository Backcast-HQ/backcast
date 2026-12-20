import { describe, expect, it } from "vitest";
import {
  CALL_CHOICES,
  callRailLeadsWords,
  FORM_CHOICES,
  parseCallRailLeads,
} from "../lib/callrail-leads.ts";

describe("CallRail lead choices", () => {
  it("accepts the choices it offers", () => {
    expect(parseCallRailLeads("qualified_calls", "all_submissions")).toEqual({
      ok: true,
      choice: { calls: "qualified_calls", forms: "all_submissions" },
    });
    expect(parseCallRailLeads("none", "none")).toEqual({
      ok: true,
      choice: { calls: "none", forms: "none" },
    });
  });

  it("refuses what it doesn't offer", () => {
    expect(parseCallRailLeads("every_call", "none").ok).toBe(false);
    expect(parseCallRailLeads("answered_first_time_calls", "none")).toEqual({
      ok: true,
      choice: { calls: "answered_first_time_calls", forms: "none" },
    });
    expect(parseCallRailLeads("none", "all_calls").ok).toBe(false);
    expect(parseCallRailLeads(null, undefined).ok).toBe(false);
    expect(CALL_CHOICES.map((c) => c.value)).toEqual([
      "none",
      "all_calls",
      "first_time_calls",
      "answered_first_time_calls",
      "qualified_calls",
    ]);
    expect(FORM_CHOICES.map((c) => c.value)).toEqual([
      "none",
      "all_submissions",
      "first_time_submissions",
      "qualified_submissions",
    ]);
  });

  it("says what counts in a sentence, or nothing when nothing does", () => {
    expect(callRailLeadsWords({ calls: "none", forms: "none" })).toBeNull();
    expect(callRailLeadsWords({ calls: "first_time_calls", forms: "none" })).toBe(
      "CallRail leads count first-time callers.",
    );
    expect(callRailLeadsWords({ calls: "qualified_calls", forms: "all_submissions" })).toBe(
      "CallRail leads count calls marked Good lead and every form submission.",
    );
  });
});
