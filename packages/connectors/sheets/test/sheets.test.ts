import { loginIdentity, PermanentError, runSync } from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { MAX_TABLE_BYTES, TableTooLargeError, type TableRow } from "@backcast/connector-csv";
import { describe, expect, it } from "vitest";
import {
  connector,
  localeDefaults,
  parseSpreadsheetId,
  previewSheet,
  tabRange,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json" with { type: "json" };

type Recording = Parameters<typeof recordedHttp>[0][number];
const ID = "1FixtureSheetAbCdEfGhIjKlMnOpQrStUvWxYz012";

const credentials = {
  clientId: "fixture-client-id.apps.example.com",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-token",
  accessToken: "fixture-access-token",
};

const context = (config: Record<string, unknown> = {}, exchanges = recordings as Recording[]) =>
  testContext({
    config: {
      spreadsheetId: ID,
      dateColumn: "Date",
      dimensions: ["Campaign"],
      measures: ["Spend", "Leads"],
      ...config,
    },
    credentials,
    http: recordedHttp(exchanges),
    accountTimeZone: "Europe/Berlin",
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
  return { result, rows: dest.rows(ctx.connectionId, "table_daily") as TableRow[], logs: ctx.logs };
};

describe("the sheets stream", () => {
  it("reads the first tab's rows in the window, serial dates and locale text alike", async () => {
    const { result, rows } = await sync();
    expect(result.error).toBeUndefined();
    expect(result.windows.map((w) => w.window)).toEqual([{ from: "2026-09-09", to: "2026-12-07" }]);
    expect(
      rows.map((r) => [r.date, r.dimensions.Campaign, r.measures.Spend, r.measures.Leads]),
    ).toEqual([
      ["2026-12-01", "Spring Radio", "1250.5", "14"],
      // A blank cell is no data, not zero.
      ["2026-12-01", "Print Insert", "2000", null],
      ["2026-12-02", "Spring Radio", "1310.25", "17"],
      ["2026-12-03", "Spring Radio", "1005.1", "11"],
      ["2026-12-03", "Print Insert", "0", "0"],
      ["2026-10-05", "Spring Radio", "400", "3"],
    ]);
  });

  it("logs the rows it left out for having no date", async () => {
    const { logs } = await sync();
    expect(logs).toContainEqual({
      message: "sheet rows without a readable date left out",
      fields: { rows: 1 },
    });
  });

  it("reads a configured range instead of the first tab", async () => {
    const range = "Notes!A:D";
    const url =
      `https://sheets.googleapis.com/v4/spreadsheets/${ID}/values/${encodeURIComponent(range)}` +
      "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS";
    const exchanges = [
      ...(recordings as Recording[]),
      {
        url,
        body: {
          values: [
            ["Date", "Campaign", "Spend", "Leads"],
            ["2026-12-04", "Web", 5, 1],
          ],
        },
      },
    ];
    const { rows } = await sync(context({ range }, exchanges));
    expect(rows).toEqual([
      {
        date: "2026-12-04",
        key: '["Web"]',
        dimensions: { Campaign: "Web" },
        measures: { Spend: "5", Leads: "1" },
      },
    ]);
  });

  it("reads text numbers the locale's way unless the config says otherwise", async () => {
    const range = "Notes!A:C";
    const url =
      `https://sheets.googleapis.com/v4/spreadsheets/${ID}/values/${encodeURIComponent(range)}` +
      "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS";
    const exchanges = [
      ...(recordings as Recording[]),
      {
        url,
        body: {
          values: [
            ["Date", "Spend", "Leads"],
            [46360, "1.500", 2],
          ],
        },
      },
    ];
    const spend = async (config: Record<string, unknown>) => {
      const ctx = context({ range, dimensions: [], ...config }, exchanges);
      return (await sync(ctx)).rows[0]?.measures.Spend;
    };
    // The sheet's locale is German: a dot groups thousands.
    expect(await spend({})).toBe("1500");
    expect(await spend({ decimalSeparator: "." })).toBe("1.5");
  });

  it("reports a missing column at check and fails the sync", async () => {
    const ctx = context({ measures: ["Spend", "Clicks"] });
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "the sheet has no column for Clicks",
    });
    expect((await sync(ctx)).result.error).toBeInstanceOf(PermanentError);
  });

  it("says a sheet is too large at check, and keeps what's loaded when it grows past it", async () => {
    const ctx = context();
    const http = ctx.http;
    ctx.http = async (req) => {
      const res = await http(req);
      if (!req.url.includes("/values/")) return res;
      return new Response("{}", { headers: { "content-length": String(MAX_TABLE_BYTES + 1) } });
    };
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "the sheet is larger than 50 MB",
    });
    const { result, rows } = await sync(ctx);
    expect(result.error).toBeInstanceOf(TableTooLargeError);
    // No window was written, so the destination was never told to clear one.
    expect(result.windows).toEqual([]);
    expect(rows).toEqual([]);
  });
});

describe("sheets accounts and logins", () => {
  it("describes the spreadsheet with no zone: its days are the brand's", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: ID,
      name: "Offline media tracker",
      timeZone: null,
      currency: null,
    });
  });

  it("keys the login by the Google account id", async () => {
    const { credentials: c, http, log, signal, reportUsage } = context();
    expect(await loginIdentity(connector, { credentials: c, http, log, signal, reportUsage })).toBe(
      "108765432109876543210",
    );
  });
});

describe("parseSpreadsheetId", () => {
  it.each([
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, ID],
    [`https://docs.google.com/spreadsheets/d/${ID}`, ID],
    [`  ${ID}  `, ID],
    ["https://example.com/not-a-sheet", null],
    ["short", null],
    [
      "https://docs.google.com/spreadsheets/d/e/2PACX-1vFixturePublishedToken0123456789/pubhtml",
      null,
    ],
  ])("finds the id in %s", (input, id) => {
    expect(parseSpreadsheetId(input)).toBe(id);
  });
});

describe("localeDefaults", () => {
  it.each([
    ["en_US", { decimalSeparator: ".", dateOrder: "mdy" }],
    ["en_GB", { decimalSeparator: ".", dateOrder: "dmy" }],
    ["de_DE", { decimalSeparator: ",", dateOrder: "dmy" }],
    ["fr_FR", { decimalSeparator: ",", dateOrder: "dmy" }],
    ["ja_JP", { decimalSeparator: ".", dateOrder: "mdy" }],
    [undefined, { decimalSeparator: ".", dateOrder: "mdy" }],
    ["not a locale!", { decimalSeparator: ".", dateOrder: "mdy" }],
  ])("reads %s", (locale, out) => {
    expect(localeDefaults(locale)).toEqual(out);
  });
});

describe("previewSheet", () => {
  const values = (range: string) =>
    `https://sheets.googleapis.com/v4/spreadsheets/${ID}/values/${encodeURIComponent(range)}` +
    "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS";
  const reader = (exchanges: Recording[]) => {
    const { credentials: c, signal } = context();
    return { credentials: c, signal, http: recordedHttp(exchanges) };
  };
  const top = [
    ["Date", "Campaign", "Spend"],
    [46357, "Spring Radio", 1250.5],
  ];

  it("reads the first tab's top rows by default, with the tabs and the locale's habits", async () => {
    const exchanges = [
      ...(recordings as Recording[]),
      { url: values("'Media ''Plan'''!1:51"), body: { values: top } },
    ];
    expect(await previewSheet(reader(exchanges), ID)).toEqual({
      spreadsheetId: ID,
      title: "Offline media tracker",
      tabs: ["Media 'Plan'", "Notes"],
      tab: "Media 'Plan'",
      values: top,
      defaults: { decimalSeparator: ",", dateOrder: "dmy" },
    });
  });

  it("reads the tab asked for, as many rows as asked", async () => {
    const exchanges = [...(recordings as Recording[]), { url: values("'Notes'!1:4"), body: {} }];
    const preview = await previewSheet(reader(exchanges), ID, { tab: "Notes", rows: 3 });
    expect(preview.tab).toBe("Notes");
    // An empty tab has no values at all.
    expect(preview.values).toEqual([]);
  });

  it("refuses a tab the spreadsheet doesn't have", async () => {
    await expect(
      previewSheet(reader(recordings as Recording[]), ID, { tab: "Gone" }),
    ).rejects.toBeInstanceOf(PermanentError);
  });
});

describe("tabRange", () => {
  it("quotes a tab name and doubles its quotes", () => {
    expect(tabRange("Media 'Plan'")).toBe("'Media ''Plan'''");
  });
});
