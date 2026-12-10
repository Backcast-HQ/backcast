import { readFileSync } from "node:fs";
import { PermanentError, runSync } from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, detectDelimiter, parseCsv, replayHttp } from "../src/index.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const URL_ = "https://files.example.com/reports/daily-spend.csv";

const context = (body = fixture("daily-spend.csv"), status = 200) =>
  testContext({
    config: {
      url: URL_,
      dateColumn: "date",
      dimensions: ["Channel", "Region"],
      measures: ["Spend", "Leads"],
    },
    credentials: {
      authorization: "Bearer fixture-file-token",
      origin: "https://files.example.com",
    },
    http: replayHttp(recordedHttp([{ url: URL_, status, body }])),
  });

describeConnectorContract(connector, { today: "2026-12-07", context: () => context() });

const sync = async (ctx = context()) => {
  const dest = new MemoryDestination();
  const result = await runSync(connector, "table_daily", ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  return { result, rows: dest.rows(ctx.connectionId, "table_daily"), logs: ctx.logs };
};

describe("the csv stream", () => {
  it("reads the window's rows, with blanks as null and exact amounts", async () => {
    const { rows } = await sync();
    expect(rows).toEqual([
      {
        date: "2026-12-01",
        key: '["Radio","North"]',
        dimensions: { Channel: "Radio", Region: "North" },
        measures: { Spend: "1250", Leads: "14" },
      },
      {
        date: "2026-12-01",
        key: '["Radio","South"]',
        dimensions: { Channel: "Radio", Region: "South" },
        measures: { Spend: "980.5", Leads: "9" },
      },
      {
        date: "2026-12-01",
        key: '["Print","North"]',
        dimensions: { Channel: "Print", Region: "North" },
        measures: { Spend: "2000", Leads: null },
      },
      // Two rows for one day and dimensions are summed.
      {
        date: "2026-12-02",
        key: '["Radio","North"]',
        dimensions: { Channel: "Radio", Region: "North" },
        measures: { Spend: "1350.25", Leads: "18" },
      },
      {
        date: "2026-12-03",
        key: '["Billboard",null]',
        dimensions: { Channel: "Billboard", Region: null },
        measures: { Spend: "-150", Leads: null },
      },
      {
        date: "2026-12-04",
        key: '["Radio","South"]',
        dimensions: { Channel: "Radio", Region: "South" },
        measures: { Spend: "1005.1", Leads: "11" },
      },
      {
        date: "2026-11-15",
        key: '["Print","South"]',
        dimensions: { Channel: "Print", Region: "South" },
        measures: { Spend: "725", Leads: "6" },
      },
    ]);
  });

  it("logs rows without a date and cells that aren't numbers", async () => {
    const { logs } = await sync();
    expect(logs).toContainEqual({
      message: "csv rows without a readable date left out",
      fields: { rows: 1 },
    });
    expect(logs).toContainEqual({
      message: "csv cells that aren't numbers read as blank",
      fields: { cells: 1 },
    });
  });

  it("fails loudly when a configured column is missing", async () => {
    const ctx = context("Day,Spend\n2026-12-01,5\n");
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "the CSV has no column for date, Channel, Region, Leads",
    });
    const { result } = await sync(ctx);
    expect(result.error).toBeInstanceOf(PermanentError);
  });

  it("names the connection after the file", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: URL_,
      name: "daily-spend.csv",
      timeZone: null,
      currency: null,
    });
  });
});

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, embedded newlines and any line ending", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n"two\nlines",3\r4,5')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["two\nlines", "3"],
      ["4", "5"],
    ]);
  });

  it("drops a byte order mark and adds no row for a final newline", () => {
    expect(parseCsv("\ufeffa,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps empty fields", () => {
    expect(parseCsv("a,,c\n,,\n")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ]);
  });

  it("refuses a quote that never closes", () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(PermanentError);
  });

  it("detects the delimiter from the header line", () => {
    expect(detectDelimiter(fixture("european.csv"))).toBe(";");
    expect(detectDelimiter("a\tb\tc\n1,2")).toBe("\t");
    expect(detectDelimiter('"a;b",c\n')).toBe(",");
  });
});
