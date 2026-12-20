import { describe, expect, it } from "vitest";
import {
  AI_DRAFT_KINDS,
  FieldChangeDraft,
  LookupDraft,
  MAX_DRAFT_LOOKUP_ENTRIES,
  NewFieldDraft,
  parseAiDraftPayload,
  TargetDraft,
} from "../src/ai-drafts.ts";
import { DraftFieldChangeInput, DraftFieldInput } from "../src/tools.ts";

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

describe("field drafts", () => {
  const field = {
    key: "channel",
    label: " Channel ",
    rules: [
      {
        match: "any",
        when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        then: { value: "Brand search" },
      },
    ],
    fallback: { value: "Other" },
  };

  it("are their own two kinds, a new field and a change", () => {
    expect(AI_DRAFT_KINDS).toContain("field");
    expect(AI_DRAFT_KINDS).toContain("field_change");
  });

  it("hold a field as the editor saves it, its label trimmed", () => {
    const parsed = parseAiDraftPayload("field", field);
    expect(parsed.label).toBe("Channel");
    expect(parsed.rules).toHaveLength(1);
    expect(parseAiDraftPayload("field_change", { ...field, fallback: null }).fallback).toBeNull();
  });

  it("refuse a key the editor refuses: a campaign field's, a built-in dimension's, or malformed", () => {
    for (const key of ["campaign_name", "platform", "Channel", "1st", "web.channel_group"]) {
      expect(NewFieldDraft.safeParse({ ...field, key }).success).toBe(false);
    }
  });

  it("refuse a broken pattern, an empty value and fields the editor doesn't have", () => {
    const rule = (when: unknown, then: unknown = { value: "x" }) => ({
      ...field,
      rules: [{ when: [when], then }],
    });
    expect(
      NewFieldDraft.safeParse(rule({ field: "campaign_name", op: "matches", pattern: "(" }))
        .success,
    ).toBe(false);
    expect(
      NewFieldDraft.safeParse(
        rule({ field: "campaign_name", op: "contains", value: "a" }, { value: "" }),
      ).success,
    ).toBe(false);
    expect(FieldChangeDraft.safeParse({ ...field, enabled: true }).success).toBe(false);
    expect(FieldChangeDraft.safeParse({ ...field, label: "  " }).success).toBe(false);
  });
});

describe("the field draft tools' input", () => {
  const brand_id = "6f1c1d1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f";
  const rule = { when: [], then: { value: "Everything" } };

  it("takes a new field's rules with no fallback by default, and a key the editor would take", () => {
    const parsed = DraftFieldInput.parse({
      brand_id,
      summary: "s",
      key: "channel",
      label: "Channel",
      rules: [rule],
    });
    expect(parsed.fallback).toBeNull();
    expect(
      DraftFieldInput.safeParse({ ...parsed, key: "campaign_name" }).success,
      "a campaign field's name",
    ).toBe(false);
    expect(DraftFieldInput.safeParse({ ...parsed, rules: [] }).success).toBe(false);
  });

  it("asks a change for something to change, and replaces each rule at most once", () => {
    const base = { brand_id, summary: "s", field: "channel" };
    expect(DraftFieldChangeInput.safeParse(base).success).toBe(false);
    expect(DraftFieldChangeInput.safeParse({ ...base, label: "Channels" }).success).toBe(true);
    expect(
      DraftFieldChangeInput.safeParse({ ...base, add_rules: [{ rule, before: 1 }] }).success,
    ).toBe(true);
    expect(
      DraftFieldChangeInput.safeParse({
        ...base,
        replace_rules: [
          { rule: 1, with: rule },
          { rule: 1, with: rule },
        ],
      }).success,
    ).toBe(false);
    // There's no way to remove: a rule's place starts at 1, and a fallback can't be cleared.
    expect(
      DraftFieldChangeInput.safeParse({ ...base, replace_rules: [{ rule: 0, with: rule }] })
        .success,
    ).toBe(false);
    expect(DraftFieldChangeInput.safeParse({ ...base, fallback: null }).success).toBe(false);
    expect(DraftFieldChangeInput.safeParse({ ...base, remove_rules: [1] }).success).toBe(false);
  });
});
