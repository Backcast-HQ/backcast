import { describe, expect, it } from "vitest";
import { parseLeadEvents } from "../lib/lead-events.ts";

describe("parseLeadEvents", () => {
  it("joins ticked and typed names, sorted and once each", () => {
    expect(
      parseLeadEvents(["form_submit_quote"], "call_click, form_submit_quote\nsign_up"),
    ).toEqual({
      ok: true,
      events: ["call_click", "form_submit_quote", "sign_up"],
    });
  });

  it("allows choosing none", () => {
    expect(parseLeadEvents([], "  ")).toEqual({ ok: true, events: [] });
  });

  it("refuses a name GA4 couldn't have given, saying which", () => {
    expect(parseLeadEvents([], "form-submit")).toMatchObject({ ok: false, error: /"form-submit"/ });
    expect(parseLeadEvents([], "1st")).toMatchObject({ ok: false });
    expect(parseLeadEvents([], "a".repeat(41))).toMatchObject({ ok: false });
  });

  it("refuses more than fifty", () => {
    const many = Array.from({ length: 51 }, (_, i) => `e${i}`).join(",");
    expect(parseLeadEvents([], many)).toMatchObject({ ok: false, error: /up to 50/ });
  });
});
