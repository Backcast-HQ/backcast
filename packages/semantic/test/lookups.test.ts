// The lookup compiler (ADR 0043, Decision 3) and how the evaluator reads a compiled lookup, against
// the examples Signal's `lookupToDimension` is built from: entries grouped by name, groups by key
// count then name, keys sorted, the first entry of a repeated key winning. Backcast's own
// differences: matching ignores case and surrounding spaces, and the fallback keeps the raw value.
import { describe, expect, it } from "vitest";
import { compileLookup, fieldValues, lookupSourcesOf, type FieldSet } from "../src/index.ts";
import type { Campaign } from "../src/fields.ts";

const forms = [
  { key: "frm_2", value: "Contact" },
  { key: "frm_1", value: "Quote" },
  { key: "frm_3", value: "Contact" },
  { key: "frm_9", value: "Newsletter" },
];
const spec = {
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" } as const,
  entries: forms,
};
const campaign: Campaign = {
  campaign_name: null,
  campaign_type: null,
  platform: "ga4",
  account_name: null,
};
const evaluate = (fields: FieldSet, key: string, dims: Record<string, string | null>) =>
  fieldValues(fields, campaign, dims)(key);

describe("compileLookup", () => {
  it("groups entries by name, by key count then name, keys sorted", () => {
    expect(compileLookup(spec)).toEqual({
      rules: [
        {
          when: [{ field: "web.event_name", op: "is_one_of", values: ["frm_2", "frm_3"] }],
          then: { value: "Contact" },
        },
        {
          when: [{ field: "web.event_name", op: "is_one_of", values: ["frm_9"] }],
          then: { value: "Newsletter" },
        },
        {
          when: [{ field: "web.event_name", op: "is_one_of", values: ["frm_1"] }],
          then: { value: "Quote" },
        },
      ],
      fallback: { field: "web.event_name" },
      lookup: { source: "ga4", dimension: "web.event_name" },
    });
  });

  it("compiles the same whatever order the entries come in", () => {
    const reversed = compileLookup({ ...spec, entries: [...forms].reverse() });
    expect(reversed).toEqual(compileLookup(spec));
  });

  it("keeps the first entry of a key listed twice, ignoring case and spaces", () => {
    const compiled = compileLookup({
      ...spec,
      entries: [
        { key: "frm_1", value: "Quote" },
        { key: " FRM_1 ", value: "Other" },
      ],
    });
    expect(compiled.rules).toEqual([
      {
        when: [{ field: "web.event_name", op: "is_one_of", values: ["frm_1"] }],
        then: { value: "Quote" },
      },
    ]);
  });

  it("compiles each fallback", () => {
    expect(compileLookup({ ...spec, fallback: { kind: "raw" } }).fallback).toEqual({
      field: "web.event_name",
    });
    expect(
      compileLookup({ ...spec, fallback: { kind: "fixed", value: "Other" } }).fallback,
    ).toEqual({ value: "Other" });
    expect(compileLookup({ ...spec, fallback: { kind: "none" } }).fallback).toBeNull();
  });
});

describe("a compiled lookup, evaluated", () => {
  const fields: FieldSet = new Map([["form_name", compileLookup(spec)]]);

  it("names a value, ignoring case and surrounding spaces", () => {
    expect(evaluate(fields, "form_name", { "web.event_name": "frm_1" })).toBe("Quote");
    expect(evaluate(fields, "form_name", { "web.event_name": " FRM_3 " })).toBe("Contact");
  });

  it("keeps the raw value it has no entry for, and tells who asks", () => {
    const missed: [string, string][] = [];
    const value = fieldValues(
      fields,
      campaign,
      { "web.event_name": "frm_8812" },
      undefined,
      (k, v) => missed.push([k, v]),
    );
    expect(value("form_name")).toBe("frm_8812");
    expect(missed).toEqual([["form_name", "frm_8812"]]);
  });

  it("answers a fixed name, or nothing, as its fallback says", () => {
    const fixed: FieldSet = new Map([
      ["form_name", compileLookup({ ...spec, fallback: { kind: "fixed", value: "Other forms" } })],
    ]);
    expect(evaluate(fixed, "form_name", { "web.event_name": "frm_8812" })).toBe("Other forms");
    const none: FieldSet = new Map([
      ["form_name", compileLookup({ ...spec, fallback: { kind: "none" } })],
    ]);
    expect(evaluate(none, "form_name", { "web.event_name": "frm_8812" })).toBeNull();
  });

  it("answers null for a row with no value, whatever the fallback", () => {
    const fixed: FieldSet = new Map([
      ["form_name", compileLookup({ ...spec, fallback: { kind: "fixed", value: "Other forms" } })],
    ]);
    for (const raw of [null, "", "(not set)"]) {
      expect(evaluate(fixed, "form_name", { "web.event_name": raw })).toBeNull();
    }
  });

  it("isn't read on another source's rows, so a field over it falls through", () => {
    const withField: FieldSet = new Map([
      ...fields,
      [
        "lead_form",
        {
          rules: [
            {
              when: [{ field: "form_name", op: "is_one_of", values: ["Contact", "Quote"] }],
              then: { value: "Lead form" },
            },
          ],
          fallback: { value: "Not a lead form" },
        },
      ],
    ]);
    const dims = { "web.event_name": "frm_1" };
    expect(fieldValues(withField, campaign, dims, () => true)("lead_form")).toBe("Lead form");
    const otherSource = (f: string) => f !== "form_name";
    expect(fieldValues(withField, campaign, dims, otherSource)("lead_form")).toBe(
      "Not a lead form",
    );
    expect(lookupSourcesOf(withField, "lead_form")).toEqual(["ga4"]);
    expect(lookupSourcesOf(withField, "form_name")).toEqual(["ga4"]);
  });

  it("answers a 10,000 entry lookup as the linear test would", () => {
    const entries = Array.from({ length: 10_000 }, (_, i) => ({
      key: `page-${i}`,
      value: `Group ${i % 7}`,
    }));
    const big: FieldSet = new Map([["group", compileLookup({ ...spec, entries })]]);
    for (const i of [0, 1, 4_999, 9_999]) {
      expect(evaluate(big, "group", { "web.event_name": `PAGE-${i}` })).toBe(`Group ${i % 7}`);
    }
    expect(evaluate(big, "group", { "web.event_name": "page-10000" })).toBe("page-10000");
  });
});
