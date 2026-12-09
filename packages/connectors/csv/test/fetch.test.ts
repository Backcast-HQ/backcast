import { AccessDeniedError, PermanentError } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { guardedGet, readText } from "../src/fetch.ts";
import { connector, parseDate, previewCsv, refuseUrl, tableColumns } from "../src/index.ts";
import { z } from "zod";

describe("refuseUrl", () => {
  it.each([
    "https://files.example.com/a.csv",
    "https://203.0.113.10/a.csv",
    "https://[2001:db8::1]/a.csv",
  ])("allows %s", (url) => {
    expect(refuseUrl(url)).toBeNull();
  });

  it.each([
    ["http://files.example.com/a.csv", "must use https"],
    ["https://user:pw@files.example.com/a.csv", "mustn't carry a login; use the credentials"],
    ["https://169.254.169.254/latest/meta-data/", "names an address that isn't public"],
    ["https://127.0.0.1/a.csv", "names an address that isn't public"],
    ["https://10.1.2.3/a.csv", "names an address that isn't public"],
    ["https://172.20.0.5/a.csv", "names an address that isn't public"],
    ["https://192.168.1.1/a.csv", "names an address that isn't public"],
    ["https://0x7f000001/a.csv", "names an address that isn't public"],
    ["https://2130706433/a.csv", "names an address that isn't public"],
    ["https://[::1]/a.csv", "names an address that isn't public"],
    ["https://[fd00::5]/a.csv", "names an address that isn't public"],
    ["https://[::ffff:10.0.0.1]/a.csv", "names an address that isn't public"],
    ["https://postgres:5432/", "names a host on the local network"],
    ["https://localhost/a.csv", "names a host on the local network"],
    ["https://metadata.google.internal/", "names a host on the local network"],
    ["https://printer.local/a.csv", "names a host on the local network"],
  ])("refuses %s", (url, why) => {
    expect(refuseUrl(url)).toBe(why);
  });

  it("is enforced by the config", () => {
    const config = connector.configSchema.safeParse({
      url: "https://169.254.169.254/x.csv",
      dateColumn: "Date",
      dimensions: [],
      measures: ["Spend"],
    });
    expect(config.success).toBe(false);
  });
});

describe("guardedGet", () => {
  const signal = new AbortController().signal;

  it("follows a redirect to a public host without the login header", async () => {
    const seen: [string, string | null][] = [];
    const http = async (req: Request) => {
      seen.push([req.url, req.headers.get("authorization")]);
      return req.url.startsWith("https://files.example.com")
        ? new Response(null, {
            status: 302,
            headers: { location: "https://cdn.example.net/a.csv" },
          })
        : new Response("Date\n");
    };
    const res = await guardedGet(
      http,
      "https://files.example.com/a.csv",
      { Authorization: "Bearer x" },
      signal,
    );
    expect(await res.text()).toBe("Date\n");
    expect(seen).toEqual([
      ["https://files.example.com/a.csv", "Bearer x"],
      ["https://cdn.example.net/a.csv", null],
    ]);
  });

  it("refuses a redirect to an internal address", async () => {
    const http = async () =>
      new Response(null, { status: 301, headers: { location: "http://169.254.169.254/" } });
    await expect(guardedGet(http, "https://files.example.com/a.csv", {}, signal)).rejects.toThrow(
      new PermanentError("the CSV URL must use https"),
    );
  });

  it("gives up on a redirect loop", async () => {
    const http = async (req: Request) =>
      new Response(null, { status: 302, headers: { location: req.url } });
    await expect(guardedGet(http, "https://files.example.com/a.csv", {}, signal)).rejects.toThrow(
      "redirects too many times",
    );
  });
});

describe("readText", () => {
  const streamed = (bytes: Uint8Array) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(bytes);
          c.enqueue(bytes);
          c.close();
        },
      }),
    );

  it("refuses a body over the limit without a content-length", async () => {
    await expect(readText(streamed(new Uint8Array(600)), 1000)).rejects.toBeInstanceOf(
      PermanentError,
    );
  });

  it("reads Windows-1252 when the bytes aren't UTF-8", async () => {
    // "Gebühren;€" as Excel on Windows saves it.
    const bytes = new Uint8Array([0x47, 0x65, 0x62, 0xfc, 0x68, 0x72, 0x65, 0x6e, 0x3b, 0x80]);
    expect(await readText(new Response(bytes), 1000)).toBe("Gebühren;€");
    expect(await readText(new Response("Gebühren;€"), 1000)).toBe("Gebühren;€");
  });
});

describe("review fixes", () => {
  it("names a file whose path has a lone percent sign", async () => {
    const url = "https://files.example.com/reports/100%.csv";
    const ctx = testContext({
      config: { url, dateColumn: "Date", dimensions: [], measures: ["Spend"] },
      credentials: {},
      http: async () => new Response(""),
    });
    expect((await connector.describeAccount?.(ctx))?.name).toBe("100%.csv");
  });

  it("refuses a column listed twice, which would be summed twice", () => {
    const columns = z.object(tableColumns);
    const base = { dateColumn: "Date", dimensions: [] };
    expect(columns.safeParse({ ...base, measures: ["Spend", "spend"] }).success).toBe(false);
    expect(columns.safeParse({ ...base, measures: ["Spend", "Leads"] }).success).toBe(true);
  });

  it.each([["2026"], ["202612"], ["5"], [2026], [202612]])(
    "doesn't read %s as a serial date",
    (cell) => {
      expect(parseDate(cell, "mdy")).toBeNull();
    },
  );
});

describe("previewCsv", () => {
  const file = "https://files.example.com/reports/Daily%20spend.csv";
  const at = (body: string, status = 200) => {
    const seen: (string | null)[] = [];
    const http = async (req: Request) => {
      seen.push(req.headers.get("authorization"));
      return new Response(body, { status });
    };
    return { http, seen, signal: new AbortController().signal };
  };

  it("reads the header and the rows asked for, named after the file", async () => {
    const body = ["Date,Spend", ...Array.from({ length: 9 }, (_, i) => `2026-12-0${i + 1},${i}`)];
    const ctx = at(body.join("\n"));
    const preview = await previewCsv(
      { ...ctx, credentials: { authorization: "Bearer fixture" } },
      file,
      { rows: 3 },
    );
    expect(preview).toEqual({
      name: "Daily spend.csv",
      values: [
        ["Date", "Spend"],
        ["2026-12-01", "0"],
        ["2026-12-02", "1"],
        ["2026-12-03", "2"],
      ],
      defaults: { dateOrder: "mdy", decimalSeparator: "." },
    });
    expect(ctx.seen).toEqual(["Bearer fixture"]);
  });

  it("reads a semicolon file as European", async () => {
    const ctx = at('"Datum";"Kosten"\n01.12.2026;"1.234,56"\n');
    const preview = await previewCsv({ ...ctx, credentials: {} }, file);
    expect(preview.defaults).toEqual({ dateOrder: "dmy", decimalSeparator: "," });
    expect(preview.values[1]).toEqual(["01.12.2026", "1.234,56"]);
  });

  it("refuses an internal address before fetching it", async () => {
    const ctx = at("Date,Spend\n");
    await expect(
      previewCsv({ ...ctx, credentials: {} }, "https://169.254.169.254/x.csv"),
    ).rejects.toThrow("the CSV URL names an address that isn't public");
    expect(ctx.seen).toEqual([]);
  });

  it("says a refused file is refused", async () => {
    const ctx = at("no", 403);
    await expect(previewCsv({ ...ctx, credentials: {} }, file)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
});
