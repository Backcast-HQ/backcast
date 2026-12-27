import { readFileSync } from "node:fs";
import { PermanentError } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  mapColumns,
  MAX_TABLE_ROWS,
  normalizeHeader,
  parseCsv,
  parseDate,
  parseNumber,
  readText,
  tableRows,
  TableTooLargeError,
  tooLarge,
} from "../src/index.ts";

describe("normalizeHeader", () => {
  it("ignores case, spacing and punctuation but keeps words", () => {
    expect(normalizeHeader("Reach (daily)")).toBe(normalizeHeader("reach_daily"));
    expect(normalizeHeader("Reach Daily")).toBe("reachdaily");
    expect(normalizeHeader("Kosten (€)")).toBe("kosten");
    expect(normalizeHeader("Net tweets & retweets")).not.toBe(normalizeHeader("net tweets"));
  });
});

describe("mapColumns", () => {
  it("finds each field, keeps the first of duplicate headers and lists what's missing", () => {
    const { resolved, missing } = mapColumns(
      ["Date", "Spend", "spend", null, 7],
      ["date", "SPEND", "Leads", "7"],
    );
    expect([...resolved]).toEqual([
      ["date", 0],
      ["SPEND", 1],
      ["7", 4],
    ]);
    expect(missing).toEqual(["Leads"]);
  });
});

describe("parseDate", () => {
  it.each([
    ["2026-12-01", "2026-12-01"],
    ["2026-12-01T23:30:00Z", "2026-12-01"],
    ["2026-1-5", "2026-01-05"],
    ["20261201", "2026-12-01"],
    ["2026/12/01", "2026-12-01"],
    ["01.12.2026", "2026-12-01"],
    ["Dec 1, 2026", "2026-12-01"],
    ["1 December 2026", "2026-12-01"],
    ["1-Dec-2026", "2026-12-01"],
    [46357, "2026-12-01"],
    [46357.75, "2026-12-01"],
    ["46357", "2026-12-01"],
  ])("reads %s", (cell, date) => {
    expect(parseDate(cell, "mdy")).toBe(date);
  });

  it("reads day and month in the configured order", () => {
    expect(parseDate("12/1/2026", "mdy")).toBe("2026-12-01");
    expect(parseDate("1/12/2026", "dmy")).toBe("2026-12-01");
    expect(parseDate("1-12-2026", "dmy")).toBe("2026-12-01");
  });

  it.each([
    ["2026-02-30"],
    ["13/01/2026"],
    ["not a date"],
    [""],
    [null],
    [0],
    [0.5],
    ["Decembr 1, 2026"],
    [true],
  ])("refuses %s", (cell) => {
    expect(parseDate(cell, "mdy")).toBeNull();
  });
});

describe("parseNumber", () => {
  it.each([
    ["1234", "1234"],
    ["1,234", "1234"],
    ["1,234.50", "1234.5"],
    ["$1,234.50", "1234.5"],
    ["USD 1,234.50", "1234.5"],
    ["1234.50 USD", "1234.5"],
    ["(150.00)", "-150"],
    ["-$5", "-5"],
    ["\u22125", "-5"],
    ["12%", "0.12"],
    ["5%", "0.05"],
    ["150.5%", "1.505"],
    ["12,5", "12.5"],
    ["0,5", "0.5"],
    [".5", "0.5"],
    ["1.234.567", "1234567"],
    ["1 234 567", "1234567"],
    ["1'234.50", "1234.5"],
    ["007", "7"],
    [12.5, "12.5"],
    [0.1, "0.1"],
    [1e21, "1000000000000000000000"],
  ])("reads %s with a decimal point", (cell, out) => {
    expect(parseNumber(cell, ".")).toBe(out);
  });

  it.each([
    ["1.234,56", "1234.56"],
    ["1.234,56 €", "1234.56"],
    ["€ 2.000", "2000"],
    ["1.500", "1500"],
    ["1 234,56", "1234.56"],
    ["12,5 %", "0.125"],
    ["-45,10", "-45.1"],
    ["1,5", "1.5"],
    ["1,234.5", "1234.5"],
  ])("reads %s with a decimal comma", (cell, out) => {
    expect(parseNumber(cell, ",")).toBe(out);
  });

  it("reads a blank cell as null, never zero", () => {
    expect(parseNumber("", ".")).toBeNull();
    expect(parseNumber("   ", ".")).toBeNull();
    expect(parseNumber(null, ".")).toBeNull();
    expect(parseNumber(undefined, ".")).toBeNull();
  });

  it.each([["n/a"], ["-"], ["12abc"], ["1.5.3"], ["1,23,456"], ["1,234.5,6"], [true], [NaN]])(
    "can't read %s",
    (cell) => {
      expect(parseNumber(cell, ".")).toBeUndefined();
    },
  );
});

describe("tableRows", () => {
  const window = { from: "2026-12-01", to: "2026-12-31" };

  it("reads a European file: semicolons, day-first dates, decimal commas", () => {
    const text = readFileSync(new URL("./fixtures/european.csv", import.meta.url), "utf8");
    const { rows } = tableRows(
      parseCsv(text),
      {
        dateColumn: "Datum",
        dimensions: ["Kanal"],
        measures: ["Kosten", "Anteil"],
        dateOrder: "dmy",
        decimalSeparator: ",",
      },
      window,
    );
    expect(
      rows.map((r) => [r.date, r.dimensions.Kanal, r.measures.Kosten, r.measures.Anteil]),
    ).toEqual([
      ["2026-12-01", "Radio", "1234.56", "0.125"],
      ["2026-12-02", "Plakat", "2000", "0.07"],
      ["2026-12-03", "Radio", "-45.1", null],
    ]);
  });

  it("names every missing column and the headers it did find", () => {
    expect(() =>
      tableRows(
        [["Day", "Cost"]],
        {
          dateColumn: "Date",
          dimensions: [],
          measures: ["Cost", "Clicks"],
          dateOrder: "mdy",
          decimalSeparator: ".",
        },
        window,
      ),
    ).toThrow(new PermanentError("no column for Date, Clicks; the header row has Day, Cost"));
  });

  it("keeps a sum null only when every summed cell is blank", () => {
    const { rows } = tableRows(
      [
        ["Date", "A", "B"],
        ["2026-12-01", "", "1"],
        ["2026-12-01", "", ""],
        ["2026-12-01", "2", ""],
      ],
      {
        dateColumn: "Date",
        dimensions: [],
        measures: ["A", "B"],
        dateOrder: "mdy",
        decimalSeparator: ".",
      },
      window,
    );
    expect(rows).toEqual([
      { date: "2026-12-01", key: "[]", dimensions: {}, measures: { A: "2", B: "1" } },
    ]);
  });
});

describe("the size limits", () => {
  const options = {
    dateColumn: "Date",
    dimensions: ["Store"],
    measures: ["Spend"],
    dateOrder: "mdy" as const,
    decimalSeparator: "." as const,
  };
  const now = new Date("2026-12-27T12:00:00Z");
  const rows = (n: number, store: (i: number) => string, date = "2026-12-01") => [
    ["Date", "Store", "Spend"],
    ...Array.from({ length: n }, (_, i) => [date, store(i), "1"]),
  ];

  it("counts different rows, so repeats that are summed don't add up to it", () => {
    expect(tooLarge(rows(MAX_TABLE_ROWS, String), options, now)).toBeNull();
    expect(
      tooLarge(
        rows(MAX_TABLE_ROWS + 1, () => "Main"),
        options,
        now,
      ),
    ).toBeNull();
    expect(tooLarge(rows(MAX_TABLE_ROWS + 1, String), options, now)).toBe(
      "the table has more than 100,000 different rows between 2026-09-29 and 2026-12-27. Mark fewer columns as text, or total the rows by day first",
    );
  });

  it("leaves out rows outside the days read", () => {
    expect(tooLarge(rows(MAX_TABLE_ROWS + 1, String, "2026-01-01"), options, now)).toBeNull();
  });

  it("stops a sync past the limit with an error that isn't retried", () => {
    const read = () =>
      tableRows(rows(MAX_TABLE_ROWS + 1, String), options, {
        from: "2026-12-01",
        to: "2026-12-01",
      });
    expect(read).toThrow(TableTooLargeError);
    expect(read).toThrow(PermanentError);
  });

  it("refuses a body past its size, by its header or as it arrives", async () => {
    const body = "x".repeat(2 * 1024 * 1024);
    const limit = 1024 * 1024;
    await expect(readText(new Response(body), limit, "the sheet")).rejects.toThrow(
      "the sheet is larger than 1 MB",
    );
    const declared = new Response("x", { headers: { "content-length": String(limit + 1) } });
    await expect(readText(declared, limit)).rejects.toThrow("the CSV is larger than 1 MB");
  });
});
