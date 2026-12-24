import { AccessDeniedError, PermanentError, ReauthRequiredError } from "@backcast/connectors-sdk";
import { egressPolicy, guardedDispatcher, guardedHttp } from "@backcast/connectors-sdk/egress";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { decodeWindows1252, guardedGet, readText } from "../src/fetch.ts";
import {
  connector,
  guessFormat,
  parseDate,
  previewCsv,
  refuseUrl,
  tableColumns,
} from "../src/index.ts";
import { z } from "zod";

describe("refuseUrl", () => {
  it.each([
    "https://files.example.com/a.csv",
    "https://93.184.215.14/a.csv",
    "https://[2606:4700:4700::1111]/a.csv",
  ])("allows %s", (url) => {
    expect(refuseUrl(url)).toBeNull();
  });

  it("allows private hosts only when a self-hoster lists them, and https always", () => {
    const closed = egressPolicy({});
    const opened = egressPolicy({ BACKCAST_EGRESS_ALLOW: "192.168.1.0/24,fd00::/8" });
    for (const url of [
      "https://192.168.1.20/a.csv",
      "https://nas.lan/a.csv",
      "https://files/a.csv",
      "https://[fd00::5]/a.csv",
    ]) {
      expect(refuseUrl(url, closed)).not.toBeNull();
      expect(refuseUrl(url, opened)).toBeNull();
    }
    // An address that isn't listed, and a metadata address, stay refused.
    expect(refuseUrl("https://10.0.0.5/a.csv", opened)).toBe("names an address that isn't public");
    expect(refuseUrl("https://169.254.169.254/", opened)).toBe(
      "names an address that isn't public",
    );
    expect(refuseUrl("http://192.168.1.20/a.csv", opened)).toBe("must use https");
  });

  it("refuses a metadata address in public space", () => {
    expect(refuseUrl("https://168.63.129.16/a.csv")).toBe("names an address that isn't public");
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
    ["https://[::ffff:a9fe:a9fe]/a.csv", "names an address that isn't public"],
    ["https://[64:ff9b::a9fe:a9fe]/a.csv", "names an address that isn't public"],
    ["https://[2002:a00:1::]/a.csv", "names an address that isn't public"],
    ["https://[::127.0.0.1]/a.csv", "names an address that isn't public"],
    ["https://127.1/a.csv", "names an address that isn't public"],
    ["https://0177.0.0.1/a.csv", "names an address that isn't public"],
    ["https://100.64.0.1/a.csv", "names an address that isn't public"],
    ["https://0.0.0.0/a.csv", "names an address that isn't public"],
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

  it("refuses a redirect to a name that resolves to a private address", async () => {
    // ctx.http as the platform passes it, with a fake resolver: the address check is its.
    const lookups: string[] = [];
    const dispatcher = guardedDispatcher({
      resolve: async (host) => {
        lookups.push(host);
        return [{ address: "10.0.0.5", family: 4 }];
      },
    });
    const network = guardedHttp({ dispatcher });
    const seen: string[] = [];
    // The first hop answers from here; the second goes out through the guarded http.
    const http = async (request: Request) => {
      seen.push(request.url);
      if (request.url === "https://files.example.com/a.csv") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://inner.example.net/a.csv" },
        });
      }
      return network(request);
    };
    await expect(guardedGet(http, "https://files.example.com/a.csv", {}, signal)).rejects.toThrow(
      new PermanentError("the CSV URL names an address that isn't public"),
    );
    expect(seen).toEqual(["https://files.example.com/a.csv", "https://inner.example.net/a.csv"]);
    expect(lookups).toEqual(["inner.example.net"]);
    await dispatcher.close();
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

  it("decodes every Windows-1252 byte the WHATWG way, whatever the runtime's TextDecoder does", () => {
    // Some Node 22 releases decode windows-1252 as Latin-1, so check against the standard's table.
    const high = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const text = decodeWindows1252(all);
    expect(text.length).toBe(256);
    expect(text.slice(0x80, 0xa0)).toBe(high);
    for (let i = 0; i < 256; i++) {
      if (i < 0x80 || i > 0x9f) expect(text.charCodeAt(i)).toBe(i);
    }
    // Longer than one chunk.
    expect(decodeWindows1252(new Uint8Array(20_000).fill(0x80))).toBe("€".repeat(20_000));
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
      {
        ...ctx,
        credentials: { authorization: "Bearer fixture", origin: "https://files.example.com" },
      },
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

describe("the connector's reads", () => {
  it("go through ctx.http, whose refusal reads as the CSV URL's", async () => {
    // A public-looking name that resolves somewhere private: refused when connecting.
    const dispatcher = guardedDispatcher({
      resolve: async () => [{ address: "169.254.169.254", family: 4 }],
    });
    const config = {
      url: "https://files.example.com/a.csv",
      dateColumn: "Date",
      dimensions: [],
      measures: ["Spend"],
    };
    const ctx = testContext({ config, credentials: {}, http: guardedHttp({ dispatcher }) });
    await expect(connector.check(ctx)).rejects.toThrow(
      new PermanentError("the CSV URL names an address that isn't public"),
    );
    await dispatcher.close();
  });
});

describe("a CSV login", () => {
  const signal = new AbortController().signal;
  const file = "https://files.example.com/a.csv";
  const login = { authorization: "Bearer fixture", origin: "https://files.example.com" };

  it("sends its header only to its own origin, never to a link elsewhere", async () => {
    const seen: string[] = [];
    const http = async (req: Request) => {
      seen.push(req.url);
      return new Response("Date,Spend\n");
    };
    await expect(
      previewCsv({ http, signal, credentials: login }, "https://elsewhere.example.net/a.csv"),
    ).rejects.toThrow("the CSV URL isn't on https://files.example.com");
    expect(seen).toEqual([]);
    await previewCsv({ http, signal, credentials: login }, file);
    expect(seen).toEqual([file]);
  });

  it("needs an origin with a header, and a header a request can carry", () => {
    const parse = (c: unknown) => connector.credentialsSchema.safeParse(c).success;
    expect(parse({})).toBe(true);
    expect(parse(login)).toBe(true);
    expect(parse({ authorization: "Bearer fixture" })).toBe(false);
    expect(parse({ origin: "https://files.example.com" })).toBe(false);
    expect(parse({ ...login, authorization: "Bearer a\r\nX-Injected: 1" })).toBe(false);
    expect(parse({ ...login, origin: "https://files.example.com/a.csv" })).toBe(false);
    expect(parse({ ...login, origin: "https://10.0.0.5" })).toBe(false);
  });

  it("blames a 401 on the login only when the answering request carried its header", async () => {
    const away = async (req: Request) =>
      req.url === file
        ? new Response(null, {
            status: 302,
            headers: { location: "https://cdn.example.net/a.csv" },
          })
        : new Response("no", { status: 401 });
    await expect(
      previewCsv({ http: away, signal, credentials: login }, file),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const http = async () => new Response("no", { status: 401 });
    await expect(previewCsv({ http, signal, credentials: {} }, file)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(previewCsv({ http, signal, credentials: login }, file)).rejects.toBeInstanceOf(
      ReauthRequiredError,
    );
  });
});

describe("guessFormat", () => {
  const rows = (...cells: string[]) => [["Date", "Value"], ...cells.map((c) => ["", c])];

  it("reads the date order from a day or month over 12", () => {
    expect(guessFormat(rows("01/12/2026", "13/12/2026"), ",").dateOrder).toBe("dmy");
    expect(guessFormat(rows("12/01/2026", "12/13/2026"), ";").dateOrder).toBe("mdy");
  });

  it("reads the decimal mark from a number whose last mark isn't a thousands one", () => {
    expect(guessFormat(rows("1.234", "12.5"), ";").decimalSeparator).toBe(".");
    expect(guessFormat(rows("1,234", "12,50 €"), ",").decimalSeparator).toBe(",");
    expect(guessFormat(rows("1.234,56 €"), ",").decimalSeparator).toBe(",");
  });

  it("falls back on the delimiter when the cells don't say", () => {
    expect(guessFormat(rows("01/02/2026", "1.234"), ";")).toEqual({
      dateOrder: "dmy",
      decimalSeparator: ",",
    });
    expect(guessFormat(rows("2026-12-01", "1,234"), ",")).toEqual({
      dateOrder: "mdy",
      decimalSeparator: ".",
    });
  });
});

describe("a redirect to a broken address", () => {
  it("is the file's lasting problem, not a retry", async () => {
    const http = async () =>
      new Response(null, { status: 302, headers: { location: "https://[bad" } });
    await expect(
      guardedGet(http, "https://files.example.com/a.csv", {}, new AbortController().signal),
    ).rejects.toThrow(new PermanentError("the CSV URL redirects to an address that isn't a URL"));
  });
});
