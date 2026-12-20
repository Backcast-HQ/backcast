import { PermanentError } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { REQUEST_DEFAULTS, type RequestConfig } from "../src/config.ts";
import {
  firstPage,
  linkNext,
  nextPage,
  readWindow,
  redactRows,
  requestRanges,
  MAX_PAGES,
  MAX_WINDOW_ROWS,
} from "../src/read.ts";
import {
  cellText,
  flatten,
  JsonNumber,
  parseJson,
  parsePath,
  recordsAt,
  walk,
} from "../src/records.ts";
import { redactor, secretValues, REDACTED } from "../src/redact.ts";
import { jsonDecimal, numberOf, recordRows } from "../src/rows.ts";
import type { Answer } from "../src/transport.ts";

const API = "https://api.example.com";

describe("parsing a response", () => {
  it("keeps every number as written", () => {
    const v = parseJson('{"a":0.1,"b":12345678901234567890123,"c":1e-7,"d":"x"}') as Record<
      string,
      unknown
    >;
    expect(v.a).toEqual(new JsonNumber("0.1"));
    expect(v.b).toEqual(new JsonNumber("12345678901234567890123"));
    expect(jsonDecimal("12345678901234567890123")).toBe("12345678901234567890123");
    expect(jsonDecimal("1e-7")).toBe("0.0000001");
    expect(jsonDecimal("-2.50E2")).toBe("-250");
    expect(jsonDecimal("-0.0")).toBe("0");
  });

  it("refuses a body that isn't JSON, or nests deeper than an API answer, without overflowing", () => {
    expect(() => parseJson("<html>")).toThrow("the response isn't JSON");
    expect(() => parseJson("[".repeat(1_000_000))).toThrow("nests deeper");
  });

  it("drops a byte order mark", () => {
    expect(parseJson("﻿[]")).toEqual([]);
  });
});

describe("the records path", () => {
  it("is dotted names and numeric indexes, nothing more", () => {
    expect(parsePath("")).toEqual([]);
    expect(parsePath("data.rows")).toEqual(["data", "rows"]);
    expect(parsePath("results[0].items")).toEqual(["results", 0, "items"]);
    expect(parsePath("[1][2]")).toEqual([1, 2]);
    for (const bad of ["a..b", ".a", "a.", "a[*]", "a[x]", "a[0]b", "a[", "a[?(@.x)]"]) {
      expect(parsePath(bad), bad).toBeNull();
    }
  });

  it("is walked over own properties only", () => {
    const body = parseJson('{"data":{"rows":[{"x":1}]}}');
    expect(walk(body, ["data", "rows", 0, "x"])).toEqual(new JsonNumber("1"));
    expect(walk(body, ["data", "constructor"])).toBeUndefined();
    expect(walk(body, ["__proto__"])).toBeUndefined();
  });

  it("must lead to a list: an error body with status 200 isn't no records", () => {
    expect(recordsAt(parseJson('{"data":{"rows":[]}}'), "data.rows")).toEqual([]);
    expect(() => recordsAt(parseJson('{"error":"bad key"}'), "data.rows")).toThrow(PermanentError);
    expect(() => recordsAt(parseJson("{}"), "")).toThrow("set the records path");
  });
});

describe("flattening a record", () => {
  it("joins nested names with dots and leaves arrays out", () => {
    const rec = flatten(parseJson('{"a":1,"b":{"c":"x","d":{"e":true}},"f":[1,2],"g":null}'));
    expect([...rec.keys()]).toEqual(["a", "b.c", "b.d.e", "g"]);
    expect(cellText(rec.get("b.d.e"))).toBe("true");
    expect(cellText(rec.get("g"))).toBeNull();
  });

  it("keeps a field called __proto__ as a field, never a prototype", () => {
    const rec = flatten(parseJson('{"__proto__":{"polluted":"yes"}}'));
    expect(rec.get("__proto__.polluted")).toBe("yes");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses more than 500 fields, nesting past 10 levels, and records that aren't objects", () => {
    const wide = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`f${i}`, i]));
    expect(() => flatten(parseJson(JSON.stringify(wide)))).toThrow("more than 500 fields");
    let deep: unknown = { x: 1 };
    for (let i = 0; i < 11; i++) deep = { n: deep };
    expect(() => flatten(parseJson(JSON.stringify(deep)))).toThrow("deeper than 10 levels");
    expect(() => flatten(parseJson("3"))).toThrow("aren't objects");
  });
});

describe("records into rows", () => {
  const records = [
    { date: "2026-12-01", c: "A", s: new JsonNumber("0.1"), k: "1,234.5" },
    { date: "2026-12-01", c: "A", s: new JsonNumber("0.2"), k: null },
    { date: "2026-11-30", c: "A", s: new JsonNumber("9"), k: "1" },
    { date: "soon", c: "B", s: new JsonNumber("1"), k: "1" },
    { date: "2026-12-02", c: "", s: "n/a", k: "2" },
  ].map((r) => new Map(Object.entries(r)));
  const mapping = {
    dateColumn: "date",
    dimensions: ["c"],
    measures: ["s", "k"],
    labels: { c: "Campaign", s: "Spend" },
  };

  it("sums records with the same date and text values exactly, cutting days outside the request", () => {
    const read = recordRows(records, mapping, { from: "2026-12-01", to: "2026-12-02" }, "UTC");
    expect(read.rows).toEqual([
      {
        date: "2026-12-01",
        key: '["A"]',
        dimensions: { Campaign: "A" },
        measures: { Spend: "0.3", k: "1234.5" },
      },
      {
        date: "2026-12-02",
        key: "[null]",
        dimensions: { Campaign: null },
        measures: { Spend: null, k: "2" },
      },
    ]);
    expect(read).toMatchObject({ undated: 1, outside: 1, unreadable: 1 });
  });

  it("reads numbers sent as strings with the configured decimal mark, JSON numbers as written", () => {
    expect(numberOf("1.234,5", ",")).toBe("1234.5");
    expect(numberOf(new JsonNumber("1.234"), ",")).toBe("1.234");
    expect(numberOf(true, ".")).toBeUndefined();
    expect(numberOf("9".repeat(500), ".")).toBeUndefined();
  });
});

describe("pagination", () => {
  const c = (pagination: RequestConfig["pagination"]): RequestConfig => ({
    ...REQUEST_DEFAULTS,
    url: `${API}/x`,
    pagination,
  });
  const answer = (headers: Record<string, string> = {}): Answer => ({
    status: 200,
    contentType: "application/json",
    size: 0,
    text: "",
    url: `${API}/x?page=1`,
    headers: new Headers(headers),
  });

  it("goes to the next page number until a page is empty", () => {
    const p = c({ mode: "page", param: "p", first: 0 });
    expect(firstPage(p)).toEqual({ page: 0 });
    expect(nextPage(p, answer(), {}, [1], { page: 0 })).toEqual({ page: { page: 1 } });
    expect(nextPage(p, answer(), {}, [], { page: 4 })).toBeNull();
  });

  it("moves the offset by the limit until a page is short", () => {
    const p = c({ mode: "offset", limit: 2 });
    expect(nextPage(p, answer(), {}, [1, 2], { offset: 0 })).toEqual({ page: { offset: 2 } });
    expect(nextPage(p, answer(), {}, [1], { offset: 2 })).toBeNull();
  });

  it("takes the cursor from the response until it's missing or empty", () => {
    const p = c({ mode: "cursor", path: "meta.next" });
    expect(nextPage(p, answer(), parseJson('{"meta":{"next":"abc"}}'), [1], {})).toEqual({
      page: { cursor: "abc" },
    });
    expect(nextPage(p, answer(), parseJson('{"meta":{"next":""}}'), [1], {})).toBeNull();
    expect(nextPage(p, answer(), parseJson('{"meta":{"next":null}}'), [1], {})).toBeNull();
  });

  it("resolves a next URL against the page that sent it", () => {
    const p = c({ mode: "next_url", from: "body", path: "links.next" });
    expect(nextPage(p, answer(), parseJson('{"links":{"next":"/x?page=2"}}'), [1], {})).toEqual({
      page: {},
      nextUrl: `${API}/x?page=2`,
    });
  });

  it("reads the Link header's rel=next by scanning, with commas and quotes", () => {
    expect(
      linkNext(
        '<https://a.example.com/x?a=1,2>; rel="prev", <https://a.example.com/x?p=3>; rel="next"',
      ),
    ).toBe("https://a.example.com/x?p=3");
    expect(linkNext("<https://a.example.com/n>; rel=next")).toBe("https://a.example.com/n");
    expect(linkNext('<https://a.example.com/n>; rel="first last"')).toBeNull();
    expect(linkNext(null)).toBeNull();
    expect(linkNext("<".repeat(5000))).toBeNull();
  });

  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json", ...headers },
    });
  const read = (config: Partial<RequestConfig>, http: (r: Request) => Promise<Response>) =>
    readWindow(
      {
        ...REQUEST_DEFAULTS,
        url: `${API}/x`,
        dateColumn: "d",
        dimensions: [],
        measures: ["n"],
        ...config,
      },
      { secrets: {} },
      "UTC",
      { from: "2026-12-01", to: "2026-12-01" },
      { http, signal: new AbortController().signal, log: () => {}, sleep: async () => {} },
    );

  it("calls a cursor seen twice an error, not an endless loop", async () => {
    await expect(
      read(
        { pagination: { mode: "cursor", path: "next", param: "c" }, recordsPath: "rows" },
        async () => json({ rows: [{ d: "2026-12-01", n: 1 }], next: "same" }),
      ),
    ).rejects.toThrow("the same next page twice");
  });

  it("refuses a next URL on another origin", async () => {
    await expect(
      read(
        { pagination: { mode: "next_url", from: "body", path: "next" }, recordsPath: "rows" },
        async () => json({ rows: [], next: "https://evil.example.com/steal" }),
      ),
    ).rejects.toThrow("the next page is on https://evil.example.com");
  });

  it("stops at 100 pages for one request", async () => {
    let n = 0;
    await expect(
      read(
        { pagination: { mode: "page", param: "p", first: 1 }, recordsPath: "rows" },
        async () => {
          n++;
          return json({ rows: [{ d: "2026-12-01", n: 1 }] });
        },
      ),
    ).rejects.toThrow(`more than ${MAX_PAGES} pages`);
    expect(n).toBe(MAX_PAGES);
  });

  it("pauses between requests when the config asks", async () => {
    const waits: number[] = [];
    let n = 0;
    await readWindow(
      {
        ...REQUEST_DEFAULTS,
        url: `${API}/x`,
        dateColumn: "d",
        dimensions: [],
        measures: ["n"],
        pauseSeconds: 2,
        pagination: { mode: "page", param: "p", first: 1 },
        recordsPath: "rows",
      },
      { secrets: {} },
      "UTC",
      { from: "2026-12-01", to: "2026-12-01" },
      {
        http: async () => json({ rows: ++n < 3 ? [{ d: "2026-12-01", n: 1 }] : [] }),
        signal: new AbortController().signal,
        log: () => {},
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
    );
    expect(waits).toEqual([2000, 2000]);
  });

  it("splits a window into ranges of at most the configured days, from the earliest date", () => {
    expect(requestRanges({ from: "2026-12-01", to: "2026-12-10" }, 4)).toEqual([
      { from: "2026-12-01", to: "2026-12-04" },
      { from: "2026-12-05", to: "2026-12-08" },
      { from: "2026-12-09", to: "2026-12-10" },
    ]);
    expect(requestRanges({ from: "2026-12-01", to: "2026-12-10" }, 31, "2026-12-09")).toEqual([
      { from: "2026-12-09", to: "2026-12-10" },
    ]);
    expect(requestRanges({ from: "2026-12-01", to: "2026-12-10" }, 31, "2027-01-01")).toEqual([]);
  });
});

describe("the redactor", () => {
  const values = secretValues(
    { token: "s3cr3t/tok+en", username: "fixture-user", password: "p@ss word" },
    {
      basic: `Basic ${Buffer.from("fixture-user:p@ss word").toString("base64")}`,
    },
  );
  const r = redactor(values);

  it("replaces each secret raw, percent-encoded and JSON-escaped, and the values made from them", () => {
    expect(r.text("t=s3cr3t/tok+en")).toBe(`t=${REDACTED}`);
    expect(r.text("t=s3cr3t%2Ftok%2Ben")).toBe(`t=${REDACTED}`);
    expect(r.text("q=p%40ss+word")).toBe(`q=${REDACTED}`);
    expect(r.text(`auth ${Buffer.from("fixture-user:p@ss word").toString("base64")}`)).toBe(
      `auth ${REDACTED}`,
    );
    expect(r.text("echo fixture-user:p@ss word")).toBe(`echo ${REDACTED}`);
    expect(r.text("nothing here")).toBe("nothing here");
  });

  it("leaves values too short to hunt for, so a one-letter password can't eat text", () => {
    expect(redactor(["ab"]).text("about")).toBe("about");
    expect(redactor(["ab"]).active).toBe(false);
  });

  it("redacts rows' text values and their keys, counting the rows it changed", () => {
    const rows = [
      {
        date: "2026-12-01",
        key: '["s3cr3t/tok+en"]',
        dimensions: { q: "s3cr3t/tok+en" },
        measures: { n: "1" },
      },
      { date: "2026-12-01", key: '["x"]', dimensions: { q: "x" }, measures: { n: "1" } },
    ];
    expect(redactRows(rows, r)).toBe(1);
    expect(rows[0]).toMatchObject({ key: `["${REDACTED}"]`, dimensions: { q: REDACTED } });
  });
});

describe("a window's rows", () => {
  it("stop at the per-window limit with a clear error, rather than filling memory", async () => {
    let page = 0;
    const http = async (req: Request) => {
      page = Number(new URL(req.url).searchParams.get("p"));
      const rows = Array.from({ length: 2500 }, (_, i) => ({
        d: "2026-12-01",
        k: `${page}-${i}`,
        n: 1,
      }));
      return new Response(JSON.stringify({ rows }), {
        headers: { "Content-Type": "application/json" },
      });
    };
    await expect(
      readWindow(
        {
          ...REQUEST_DEFAULTS,
          url: `${API}/x`,
          dateColumn: "d",
          dimensions: ["k"],
          measures: ["n"],
          pagination: { mode: "page", param: "p", first: 1 },
          recordsPath: "rows",
        },
        { secrets: {} },
        "UTC",
        { from: "2026-12-01", to: "2026-12-01" },
        { http, signal: new AbortController().signal, log: () => {}, sleep: async () => {} },
      ),
    ).rejects.toThrow(`more than ${MAX_WINDOW_ROWS} rows`);
    // Stopped at the 41st page, long before the 100-page limit.
    expect(page).toBe(41);
  });
});
