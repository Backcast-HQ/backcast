import { describe, expect, it } from "vitest";
import {
  LookupDraft,
  MAX_DRAFT_LOOKUP_ENTRIES,
  parseAiDraftPayload,
  TargetDraft,
} from "../src/ai-drafts.ts";

const lookup = {
  key: "form_name",
  label: "Form name",
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" },
};
const id = "6f1c1d1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f";

describe("LookupDraft", () => {
  it("holds a new lookup with its entries, trimmed", () => {
    const draft = LookupDraft.parse({
      mode: "new",
      lookup,
      entries: [{ key: " generate_lead ", value: " Lead form " }],
    });
    expect(draft).toEqual({
      mode: "new",
      lookup,
      entries: [{ key: "generate_lead", value: "Lead form" }],
    });
    expect(parseAiDraftPayload("lookup", draft)).toEqual(draft);
  });

  it("refuses a new lookup the lookup schema refuses", () => {
    const other = { ...lookup, source: "meta-ads", dimension: "ga4.form_id" };
    expect(LookupDraft.safeParse({ mode: "new", lookup: other, entries: [] }).success).toBe(false);
  });

  it("needs at least one name for an existing lookup", () => {
    const parsed = LookupDraft.safeParse({ mode: "names", lookup_id: id, entries: [] });
    expect(parsed.error?.issues[0]?.message).toBe("Name at least one value");
  });

  it("refuses a value listed twice, ignoring case and spaces", () => {
    const parsed = LookupDraft.safeParse({
      mode: "names",
      lookup_id: id,
      entries: [
        { key: "frm_1", value: "Contact" },
        { key: " FRM_1", value: "Quote" },
      ],
    });
    expect(parsed.error?.issues[0]?.message).toMatch(/listed twice/);
  });

  it(`names at most ${MAX_DRAFT_LOOKUP_ENTRIES} values`, () => {
    const entries = Array.from({ length: MAX_DRAFT_LOOKUP_ENTRIES + 1 }, (_, i) => ({
      key: `v${i}`,
      value: `Name ${i}`,
    }));
    expect(LookupDraft.safeParse({ mode: "names", lookup_id: id, entries }).success).toBe(false);
    expect(
      LookupDraft.safeParse({ mode: "names", lookup_id: id, entries: entries.slice(1) }).success,
    ).toBe(true);
  });
});

describe("TargetDraft", () => {
  const target = {
    engagement_id: id,
    reads: "brand",
    metric_key: "spend@meta-ads",
    rule: "stay_below",
    period: "month",
    value: "9000",
    valid_from: "2026-12-01",
  };

  it("is internal and not primary unless it says otherwise", () => {
    expect(parseAiDraftPayload("target", target)).toEqual({
      ...target,
      visibility: "internal",
      primary: false,
    });
    expect(TargetDraft.parse({ ...target, visibility: "shared" }).visibility).toBe("shared");
  });

  it("refuses a value that isn't a plain number, and fields the form doesn't have", () => {
    expect(TargetDraft.safeParse({ ...target, value: "9,000" }).success).toBe(false);
    expect(TargetDraft.safeParse({ ...target, value: "1e4" }).success).toBe(false);
    expect(TargetDraft.safeParse({ ...target, effort_id: id }).success).toBe(false);
    expect(TargetDraft.safeParse({ ...target, visibility: "public" }).success).toBe(false);
  });
});
