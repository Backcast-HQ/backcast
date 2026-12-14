// The sheet wizard's reading and checking: what each column looks like, the mapping it starts
// from, and what stops a mapping being saved.
import { describe, expect, it } from "vitest";
import {
  checkMapping,
  columnLetter,
  mappingColumns,
  postedMapping,
  roleOf,
  suggestedMapping,
} from "../lib/table-mapping.ts";
import { previewTable } from "../lib/table-preview.ts";

const US = { dateOrder: "mdy", decimalSeparator: "." } as const;

const sheet = [
  ["Day", "Channel", "Spend ($)", "Leads", "Notes", "", "spend"],
  [46357, "Radio", 1250.5, 14, "first week", "x", 1],
  ["12/2/2026", "Print", "$2,000.00", "", "", "", 2],
  ["Dec 3, 2026", "Radio", "1,310.25", "n/a", "", "", 3],
  [],
  ["total", "", 4560.75, 14, "", "", 6],
];

describe("previewTable", () => {
  const preview = previewTable(sheet, US);

  it("counts what each column holds, reading cells as the connector will", () => {
    expect(preview.rows).toBe(4);
    const [day, channel, spend, leads, notes] = preview.columns;
    expect(day).toMatchObject({ header: "Day", filled: 4, dates: 3, suggested: "text" });
    expect(day?.samples).toEqual([
      { text: "46357", date: "2026-12-01" },
      { text: "12/2/2026", date: "2026-12-02" },
      { text: "Dec 3, 2026", date: "2026-12-03" },
    ]);
    expect(channel).toMatchObject({ filled: 3, numbers: 0, suggested: "text" });
    expect(spend).toMatchObject({ filled: 4, numbers: 4, suggested: "number" });
    // "n/a" isn't a number: two of three filled cells are.
    expect(leads).toMatchObject({ filled: 3, numbers: 2, suggested: "text" });
    expect(notes).toMatchObject({ filled: 1, suggested: "text" });
  });

  it("suggests the column most like dates, with a date-like name winning a tie", () => {
    expect(preview.suggestedDate).toBe("Day");
    expect(
      previewTable(
        [
          ["Logged", "When"],
          ["2026-12-01", "2026-12-02"],
        ],
        US,
      ).suggestedDate,
    ).toBe("Logged");
    expect(previewTable([["Name"], ["x"]], US).suggestedDate).toBeNull();
  });

  it("marks columns that can't be read: no header, or one another column already has", () => {
    const blank = preview.columns[5];
    const repeat = preview.columns[6];
    expect(blank?.problem).toMatch(/Column F has no header/);
    expect(blank?.suggested).toBe("skip");
    expect(repeat?.problem).toMatch(/same header as column C/);
  });

  it("reads numbers and dates typed the locale's way", () => {
    const de = previewTable(
      [
        ["Datum", "Kosten"],
        ["03.12.2026", "1.500,5"],
        ["4/12/2026", "2.000"],
      ],
      { dateOrder: "dmy", decimalSeparator: "," },
    );
    expect(de.columns[0]?.samples.map((s) => s.date)).toEqual(["2026-12-03", "2026-12-04"]);
    expect(de.columns[1]).toMatchObject({ numbers: 2, suggested: "number" });
  });

  it("has no columns for an empty tab", () => {
    expect(previewTable([], US)).toEqual({ rows: 0, columns: [], suggestedDate: null });
  });
});

describe("checkMapping", () => {
  const preview = previewTable(sheet, US);
  const start = suggestedMapping(preview);

  it("starts from the suggested date column and each column's look", () => {
    expect(start).toEqual({
      dateColumn: "Day",
      roles: { Channel: "text", "Spend ($)": "number", Leads: "text", Notes: "text" },
    });
  });

  it("warns about rows without a date and number columns with other things in them", () => {
    const problems = checkMapping(preview, {
      ...start,
      roles: { ...start.roles, Leads: "number" },
    });
    expect(problems).toEqual([
      {
        column: "Day",
        message: "1 of the 4 rows read has no date here and would be left out.",
        blocking: false,
      },
      {
        column: "Leads",
        message: "1 of the 3 filled cells isn't a number and would read as blank.",
        blocking: false,
      },
    ]);
  });

  it("blocks a mapping with no date, no number, or a date column with no dates", () => {
    const blocking = (m: Parameters<typeof checkMapping>[1]) =>
      checkMapping(preview, m)
        .filter((p) => p.blocking)
        .map((p) => p.message);
    expect(blocking({ ...start, dateColumn: "" })).toEqual([
      "Choose the column that dates each row.",
    ]);
    expect(blocking({ ...start, roles: { Channel: "text" } })).toEqual([
      "Mark at least one column as a number: numbers are what reports add up.",
    ]);
    expect(blocking({ ...start, dateColumn: "Channel" })[0]).toMatch(/None of Channel's cells/);
    expect(blocking({ ...start, dateColumn: "Gone" })[0]).toMatch(/isn't in the sheet/);
    expect(blocking({ ...start, roles: { ...start.roles, Gone: "number" } })[0]).toMatch(
      /Gone isn't in the sheet any more/,
    );
    expect(blocking({ ...start, roles: { ...start.roles, spend: "number" } })[0]).toMatch(
      /same header as column C/,
    );
  });

  it("blocks more columns than the connector reads", () => {
    const headers = ["Date", ...Array.from({ length: 51 }, (_, i) => `m${i}`)];
    const wide = previewTable([headers, ["2026-12-01", ...headers.slice(1).map(() => 1)]], US);
    const roles = Object.fromEntries(headers.slice(1).map((h) => [h, "number" as const]));
    expect(checkMapping(wide, { dateColumn: "Date", roles })[0]?.message).toBe(
      "Mark at most 50 columns as numbers.",
    );
  });

  it("gives the connector's columns in the sheet's order, without the date or skipped ones", () => {
    expect(
      mappingColumns(preview, {
        dateColumn: "Day",
        roles: { Channel: "text", "Spend ($)": "number", Leads: "skip", Notes: "text" },
      }),
    ).toEqual({ dateColumn: "Day", dimensions: ["Channel", "Notes"], measures: ["Spend ($)"] });
  });
});

describe("postedMapping", () => {
  it("reads the wizard's fields, the first of a repeated header winning", () => {
    const form = new FormData();
    form.set("dateColumn", "Day");
    for (const [i, header, role] of [
      [0, "Day", null],
      [1, "Spend", "number"],
      [2, "Spend", "text"],
      [3, "Notes", "bogus"],
    ] as const) {
      form.set(`header-${i}`, header);
      if (role) form.set(`role-${i}`, role);
    }
    expect(postedMapping(form)).toEqual({
      headers: ["Day", "Spend", "Spend", "Notes"],
      mapping: { dateColumn: "Day", roles: { Day: "skip", Spend: "number" } },
    });
  });
});

describe("columnLetter", () => {
  it.each([
    [0, "A"],
    [25, "Z"],
    [26, "AA"],
    [701, "ZZ"],
    [702, "AAA"],
  ])("names column %i %s", (i, letter) => {
    expect(columnLetter(i)).toBe(letter);
  });
});

describe("dates and odd headers", () => {
  it("skips a second date column rather than adding up its serial numbers", () => {
    const preview = previewTable(
      [
        ["Candidates", "Date", "End date", "Week start", "Spend"],
        [25000, 46357, 46364, 46356, 10],
        [26000, 46358, 46365, 46356, 20],
      ],
      US,
    );
    // Candidates' numbers read as serials too, but its name isn't a date's.
    expect(preview.suggestedDate).toBe("Date");
    expect(preview.columns.map((c) => c.suggested)).toEqual([
      "number",
      "skip",
      "skip",
      "skip",
      "number",
    ]);
    expect(suggestedMapping(preview).roles).toEqual({
      Candidates: "number",
      "End date": "skip",
      "Week start": "skip",
      Spend: "number",
    });
  });

  it("keeps the role of a column headed like an object's own property", () => {
    const preview = previewTable(
      [
        ["Date", "constructor", "__proto__", "toString"],
        ["2026-12-01", 1, 2, "a"],
      ],
      US,
    );
    const mapping = suggestedMapping(preview);
    expect(roleOf(mapping, "constructor")).toBe("number");
    expect(roleOf(mapping, "__proto__")).toBe("number");
    expect(roleOf(mapping, "valueOf")).toBeUndefined();
    expect(checkMapping(preview, mapping).filter((p) => p.blocking)).toEqual([]);
    expect(mappingColumns(preview, mapping).measures).toEqual(["constructor", "__proto__"]);

    const form = new FormData();
    form.set("dateColumn", "Date");
    ["Date", "constructor", "__proto__", "toString"].forEach((h, i) => form.set(`header-${i}`, h));
    form.set("role-1", "skip");
    form.set("role-2", "number");
    form.set("role-3", "text");
    const posted = postedMapping(form).mapping;
    expect(roleOf(posted, "constructor")).toBe("skip");
    expect(roleOf(posted, "__proto__")).toBe("number");
    expect(mappingColumns(preview, posted)).toMatchObject({
      dimensions: ["toString"],
      measures: ["__proto__"],
    });
  });
});
