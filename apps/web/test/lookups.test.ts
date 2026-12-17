// The Fields page's lookups, read without a database (ADR 0043, Decision 7): a pasted table or a
// CSV file read into entries with a preview, the list written as a CSV file and read back, the
// draft's problems, and the change log in words.
import type { LookupChangeDetail } from "@backcast/core/lookups";
import { describe, expect, it } from "vitest";
import {
  changeLines,
  entriesCsv,
  entryProblems,
  previewImport,
  stateBefore,
  tableRows,
  unnamedCsv,
  unnamedShare,
} from "../lib/lookups.ts";

describe("values without a name", () => {
  it("says the share unnamed, rounded, and nothing when there's no total", () => {
    expect(unnamedShare({ total: "200", unnamedTotal: "25" })).toBe("13%");
    expect(unnamedShare({ total: "1000", unnamedTotal: "1" })).toBe("under 1%");
    expect(unnamedShare({ total: "0", unnamedTotal: "0" })).toBeNull();
  });

  it("downloads them with blank names, to fill in and import", () => {
    const csv = unnamedCsv([{ value: "frm_8812" }, { value: "=x" }], "Event");
    expect(csv).toBe("Event,Name\r\nfrm_8812,\r\n'=x,\r\n");
  });
});

const current = [
  { key: "frm_1", value: "Contact" },
  { key: "frm_2", value: "Quote" },
];

describe("tableRows", () => {
  it("reads two tab-separated columns from a spreadsheet", () => {
    expect(tableRows("frm_1\tContact\r\nfrm_3\tNewsletter\n\n")).toEqual([
      ["frm_1", "Contact"],
      ["frm_3", "Newsletter"],
    ]);
  });

  it("reads CSV with quoted commas, quotes and line breaks, and a byte order mark", () => {
    expect(tableRows('﻿key,name\r\n"a,b","Say ""hi"""\n"multi\nline",x')).toEqual([
      ["key", "name"],
      ["a,b", 'Say "hi"'],
      ["multi\nline", "x"],
    ]);
  });
});

describe("previewImport", () => {
  it("merges: added, renamed, unchanged, with a header row skipped", () => {
    const p = previewImport(
      current,
      "Event name\tName\nfrm_1\tContact\nFRM_2 \tQuote form\nfrm_3\tNewsletter",
      "merge",
      "Event name",
    );
    expect(p.added).toEqual([{ key: "frm_3", value: "Newsletter" }]);
    expect(p.renamed).toEqual([{ key: "frm_2", from: "Quote", to: "Quote form" }]);
    expect(p.unchanged).toBe(1);
    expect(p.refused).toEqual([]);
    expect(p.removed).toEqual([]);
    expect(p.entries).toEqual([
      { key: "frm_1", value: "Contact" },
      { key: "FRM_2", value: "Quote form" },
      { key: "frm_3", value: "Newsletter" },
    ]);
    expect(p.problem).toBeNull();
  });

  it("replaces: what the file doesn't list goes", () => {
    const p = previewImport(current, "frm_3,Newsletter", "replace", "Event name");
    expect(p.removed.map((e) => e.key)).toEqual(["frm_1", "frm_2"]);
    expect(p.entries).toEqual([{ key: "frm_3", value: "Newsletter" }]);
  });

  it("refuses blanks, long values and a key listed twice, by line", () => {
    const long = "x".repeat(501);
    const p = previewImport([], `a\tA\n\tB\nc\t\n${long}\tL\nA \tAgain`, "merge", "Event name");
    expect(p.refused.map((r) => [r.line, r.reason])).toEqual([
      [2, "blank"],
      [3, "blank"],
      [4, "too_long"],
      [5, "listed_twice"],
    ]);
    expect(p.entries).toEqual([{ key: "a", value: "A" }]);
  });

  it("says when nothing can be used, or when it would be too many", () => {
    expect(previewImport([], "\tx", "merge", "Event name").problem).toMatch(/Nothing in it/);
    const many = Array.from({ length: 10_001 }, (_, i) => `k${i}\tN`).join("\n");
    expect(previewImport([], many, "merge", "Event name").problem).toMatch(/10,001 entries/);
  });
});

describe("entriesCsv", () => {
  it("writes a header and the entries by value, guarding formulas, and reads back the same", () => {
    const entries = [
      { key: "=cmd", value: "Risky" },
      { key: "a,b", value: 'Say "hi"' },
    ];
    const csv = entriesCsv(entries, "Campaign ID");
    expect(csv).toBe('Campaign ID,Name\r\n\'=cmd,Risky\r\n"a,b","Say ""hi"""\r\n');
    const back = previewImport([], csv, "replace", "Campaign ID");
    expect(back.refused).toEqual([]);
    expect(back.entries).toEqual(entries);
  });
});

describe("entryProblems", () => {
  it("marks blank rows and the second of a key listed twice, ignoring case and spaces", () => {
    const problems = entryProblems([
      { key: "a", value: "A" },
      { key: "", value: "B" },
      { key: " A ", value: "C" },
    ]);
    expect([...problems.keys()]).toEqual([1, 2]);
    expect(problems.get(2)).toMatch(/listed twice/);
  });
});

describe("changeLines", () => {
  it("says what a save changed", () => {
    expect(
      changeLines({
        action: "imported",
        label: { from: "Forms", to: "Form name" },
        fallback: { from: { kind: "raw" }, to: { kind: "fixed", value: "Other" } },
        added: [{ key: "frm_3", value: "Newsletter" }],
        renamed: [{ key: "frm_2", from: "Quote", to: "Quote form" }],
        counts: { added: 1, renamed: 1, removed: 0 },
      }),
    ).toEqual([
      "Imported from a paste or a file.",
      "Renamed from “Forms” to “Form name”.",
      "Values with no name: keep the raw value became “Other”.",
      "Added 1 entry (frm_3 → Newsletter).",
      "Renamed 1 entry (frm_2: Quote → Quote form).",
    ]);
    expect(
      changeLines({
        action: "created",
        lookup: {
          key: "form_name",
          label: "Form name",
          source: "ga4",
          dimension: "web.event_name",
          fallback: { kind: "raw" },
        },
        counts: { added: 0, renamed: 0, removed: 0 },
      }),
    ).toEqual(["Made with 0 entries."]);
  });
});

describe("stateBefore", () => {
  const now = {
    label: "Form name",
    fallback: { kind: "raw" } as const,
    entries: [
      { key: "frm_1", value: "Contact us" },
      { key: "frm_3", value: "Newsletter" },
    ],
  };
  const changes: { id: string; detail: LookupChangeDetail }[] = [
    {
      id: "c3",
      detail: {
        action: "edited" as const,
        renamed: [{ key: "frm_1", from: "Contact", to: "Contact us" }],
        counts: { added: 0, renamed: 1, removed: 0 },
      },
    },
    {
      id: "c2",
      detail: {
        action: "imported" as const,
        label: { from: "Forms", to: "Form name" },
        added: [{ key: "frm_3", value: "Newsletter" }],
        removed: [{ key: "frm_2", value: "Quote" }],
        counts: { added: 1, renamed: 0, removed: 1 },
      },
    },
    {
      id: "c1",
      detail: {
        action: "created" as const,
        lookup: {
          key: "form_name",
          label: "Forms",
          source: "ga4",
          dimension: "web.event_name",
          fallback: { kind: "raw" as const },
        },
        counts: { added: 2, renamed: 0, removed: 0 },
      },
    },
  ];

  it("reverses the change and every later one", () => {
    expect(stateBefore(now, changes, "c3")?.entries).toEqual([
      { key: "frm_1", value: "Contact" },
      { key: "frm_3", value: "Newsletter" },
    ]);
    expect(stateBefore(now, changes, "c2")).toEqual({
      label: "Forms",
      fallback: { kind: "raw" },
      entries: [
        { key: "frm_1", value: "Contact" },
        { key: "frm_2", value: "Quote" },
      ],
    });
  });

  it("can't undo the making, or a change the log doesn't list in full", () => {
    expect(stateBefore(now, changes, "c1")).toBeNull();
    const big: { id: string; detail: LookupChangeDetail }[] = [
      {
        id: "c9",
        detail: {
          action: "imported" as const,
          added: [{ key: "a", value: "A" }],
          counts: { added: 1_500, renamed: 0, removed: 0 },
        },
      },
      ...changes,
    ];
    expect(stateBefore(now, big, "c3")).toBeNull();
  });
});
