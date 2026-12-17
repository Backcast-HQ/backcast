import { describe, expect, it } from "vitest";
import {
  diffEntries,
  LookupChangeDetail,
  LookupEntries,
  LookupFallback,
  LookupInput,
  matchKey,
  MAX_LOGGED_ENTRIES,
  MAX_LOOKUP_ENTRIES,
  sameFallback,
} from "../src/lookups.ts";

const input = {
  key: "form_name",
  label: "Form name",
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" },
};

describe("lookup schemas (ADR 0043)", () => {
  it("takes one source and one of its own dimensions, never Backcast's", () => {
    expect(LookupInput.safeParse(input).success).toBe(true);
    const ok = (over: object) => LookupInput.safeParse({ ...input, ...over }).success;
    expect(ok({ dimension: "campaign_name" })).toBe(true);
    expect(ok({ dimension: "campaign_id" })).toBe(true);
    expect(ok({ source: "connection:00000000-0000-4000-8000-000000000001" })).toBe(true);
    expect(ok({ dimension: "platform" })).toBe(false);
    expect(ok({ dimension: "connection" })).toBe(false);
    expect(ok({ dimension: "web.nope" })).toBe(false);
    expect(ok({ source: "GA4" })).toBe(false);
    expect(ok({ key: "campaign_name" })).toBe(false);
  });

  it("keeps the raw value by default, or a fixed name, or none", () => {
    for (const f of [{ kind: "raw" }, { kind: "fixed", value: "Other forms" }, { kind: "none" }]) {
      expect(LookupFallback.safeParse(f).success, f.kind).toBe(true);
    }
    expect(LookupFallback.safeParse({ kind: "fixed", value: " " }).success).toBe(false);
    expect(sameFallback({ kind: "fixed", value: "a" }, { kind: "fixed", value: "b" })).toBe(false);
    expect(sameFallback({ kind: "raw" }, { kind: "raw" })).toBe(true);
  });

  it("trims entries, matches ignoring case, and refuses a key listed twice or blank", () => {
    const parsed = LookupEntries.parse([{ key: " frm_1 ", value: " Contact " }]);
    expect(parsed).toEqual([{ key: "frm_1", value: "Contact" }]);
    expect(matchKey(" FRM_1 ")).toBe("frm_1");
    const twice = LookupEntries.safeParse([
      { key: "Frm_1", value: "a" },
      { key: "frm_1 ", value: "b" },
    ]);
    expect(twice.success).toBe(false);
    expect(twice.error?.issues[0]?.path).toEqual([1, "key"]);
    expect(LookupEntries.safeParse([{ key: "", value: "a" }]).success).toBe(false);
    expect(LookupEntries.safeParse([{ key: "a".repeat(501), value: "a" }]).success).toBe(false);
    expect(LookupEntries.safeParse([{ key: "a", value: "a".repeat(201) }]).success).toBe(false);
    const many = Array.from({ length: MAX_LOOKUP_ENTRIES + 1 }, (_, i) => ({
      key: `k${i}`,
      value: "v",
    }));
    expect(LookupEntries.safeParse(many).success).toBe(false);
  });

  it("says what a save changed: added, renamed and removed, by match key", () => {
    expect(diffEntries([{ key: "a", value: "A" }], [{ key: "A", value: "A" }])).toBeNull();
    expect(
      diffEntries(
        [
          { key: "a", value: "A" },
          { key: "b", value: "B" },
        ],
        [
          { key: "a", value: "Alpha" },
          { key: "c", value: "C" },
        ],
      ),
    ).toEqual({
      added: [{ key: "c", value: "C" }],
      renamed: [{ key: "a", from: "A", to: "Alpha" }],
      removed: [{ key: "b", value: "B" }],
      counts: { added: 1, renamed: 1, removed: 1 },
    });
  });

  it("lists up to 1,000 entries a change, then counts", () => {
    const after = Array.from({ length: MAX_LOGGED_ENTRIES + 5 }, (_, i) => ({
      key: `k${i}`,
      value: "v",
    }));
    const diff = diffEntries([], after);
    expect(diff?.added).toHaveLength(MAX_LOGGED_ENTRIES);
    expect(diff?.counts.added).toBe(MAX_LOGGED_ENTRIES + 5);
    expect(LookupChangeDetail.safeParse({ action: "imported", ...diff }).success).toBe(true);
  });
});
