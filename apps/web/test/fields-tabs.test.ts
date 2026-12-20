import { describe, expect, it } from "vitest";
import { draftHref } from "../lib/assistant/chat.ts";
import { draftTab, FIELDS_TABS, fieldsTab, fieldsTabHref } from "../lib/fields-tabs.ts";

describe("the Fields page's tabs", () => {
  it("opens the tab asked for, and Fields for anything else", () => {
    expect(fieldsTab("lookups")).toBe("lookups");
    expect(fieldsTab("metrics")).toBe("metrics");
    expect(fieldsTab("sources")).toBe("sources");
    expect(fieldsTab("fields")).toBe("fields");
    expect(fieldsTab(undefined)).toBe("fields");
    expect(fieldsTab("Lookups")).toBe("fields");
    expect(fieldsTab("lead-events")).toBe("fields");
    expect(fieldsTab(["lookups", "metrics"])).toBe("fields");
  });

  it("links Fields at the page's own address and each other tab by its query", () => {
    expect(FIELDS_TABS.map((t) => fieldsTabHref("/w/demo/b/b1/fields", t))).toEqual([
      "/w/demo/b/b1/fields",
      "/w/demo/b/b1/fields?tab=lookups",
      "/w/demo/b/b1/fields?tab=metrics",
      "/w/demo/b/b1/fields?tab=sources",
    ]);
  });

  it("opens a draft on its kind's tab", () => {
    expect(draftTab("lookup")).toBe("lookups");
    expect(draftTab("custom_metric")).toBe("metrics");
    expect(draftHref("/b/b1/fields", { id: "d1", kind: "lookup" })).toBe(
      "/b/b1/fields?tab=lookups&draft=d1#lookups",
    );
    expect(draftHref("/b/b1/fields", { id: "d2", kind: "custom_metric" })).toBe(
      "/b/b1/fields?tab=metrics&draft=d2#custom-metrics",
    );
  });
});
