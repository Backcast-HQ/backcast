import { PermanentError } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  config,
  credentials,
  refusedHeader,
  REQUEST_DEFAULTS,
  requestConfig,
  secretNames,
  type RequestConfig,
} from "../src/config.ts";
import { formatDate, readDate } from "../src/dates.ts";
import { buildRequest, describeRequest, type Secrets } from "../src/request.ts";
import { parseTemplate, TemplateError } from "../src/template.ts";

const API = "https://api.example.com";
const req = (over: Partial<RequestConfig> = {}): RequestConfig => ({
  ...REQUEST_DEFAULTS,
  url: `${API}/v1/stats`,
  ...over,
});
const secrets: Secrets = { origin: API, values: { token: "tok-secret-1", api_key: "k y/&=" } };
const range = { from: "2026-12-01", to: "2026-12-07" };
const problems = (c: unknown) =>
  requestConfig.safeParse(c).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("placeholders", () => {
  it("are read with literal text around them, and a lone {{ is text", () => {
    expect(parseTemplate("Token {{secret.token}} and {{ start }}")).toEqual([
      "Token ",
      { kind: "secret", name: "token" },
      " and ",
      { kind: "start" },
    ]);
    expect(parseTemplate("a {{ b")).toEqual(["a {{ b"]);
  });

  it("are only the ones Backcast fills: anything else in braces is refused", () => {
    expect(() => parseTemplate("{{env.HOME}}")).toThrow(TemplateError);
    expect(() => parseTemplate("{{secret.Bad-Name}}")).toThrow(TemplateError);
    expect(() => parseTemplate("{{ start | upper }}")).toThrow(TemplateError);
  });

  it("read a long run of braces in one pass", () => {
    const text = "{{".repeat(50_000);
    const t = Date.now();
    expect(() => parseTemplate(text)).not.toThrow();
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("a request config", () => {
  it("takes the defaults and a plain https URL", () => {
    expect(problems(req())).toEqual([]);
  });

  it("refuses a URL that isn't https, carries a login, or names a private address", () => {
    expect(problems(req({ url: "http://api.example.com/x" }))).toEqual([
      "url: the URL must use https",
    ]);
    expect(problems(req({ url: "https://u:p@api.example.com/x" }))[0]).toMatch(/login/);
    expect(problems(req({ url: "https://169.254.169.254/latest" }))[0]).toMatch(/isn't public/);
    expect(problems(req({ url: "https://intranet/x" }))[0]).toMatch(/local network/);
  });

  it("keeps secrets out of the URL, which every member sees", () => {
    expect(problems(req({ url: `${API}/v1/{{secret.token}}` }))[0]).toMatch(
      /a secret can't go in the URL/,
    );
    expect(problems(req({ url: `${API}/v1/{{start}}/{{end}}` }))).toEqual([]);
    expect(problems(req({ url: `${API}/v1/{{page}}` }))[0]).toMatch(
      /\{\{page\}\} can't be used here/,
    );
  });

  it("refuses the headers Backcast owns, and names that aren't tokens", () => {
    for (const name of [
      "Host",
      "content-length",
      "Transfer-Encoding",
      "Proxy-Authorization",
      "Proxy-Anything",
      "X-HTTP-Method-Override",
      "X-Method-Override",
      ":authority",
      "Bad Name",
    ]) {
      expect(refusedHeader(name), name).not.toBeNull();
    }
    expect(refusedHeader("X-Forwarded-For")).toBeNull();
    // A header Connection names is hop-by-hop, so it's the connector's too.
    expect(
      problems(
        req({
          headers: [
            { name: "Connection", value: "X-Hop" },
            { name: "X-Hop", value: "1" },
          ],
        }),
      ),
    ).toHaveLength(2);
  });

  it("refuses CR, LF and other control characters in a header value", () => {
    expect(problems(req({ headers: [{ name: "X-A", value: "a\r\nHost: evil" }] }))[0]).toMatch(
      /characters a header can't/,
    );
  });

  it("limits headers, query parameters and the size of header values", () => {
    const many = Array.from({ length: 31 }, (_, i) => ({ name: `X-${i}`, value: "v" }));
    expect(problems(req({ headers: many }))).not.toEqual([]);
    expect(problems(req({ headers: [{ name: "X-Big", value: "a".repeat(9000) }] }))[0]).toMatch(
      /8 KB/,
    );
    expect(
      problems(req({ query: Array.from({ length: 51 }, () => ({ name: "q", value: "1" })) })),
    ).not.toEqual([]);
  });

  it("refuses a body on GET, JSON that doesn't parse, and a page placeholder without paging", () => {
    expect(problems(req({ body: { type: "json", text: "{}" } }))).toEqual([
      "body: a GET request has no body",
    ]);
    expect(problems(req({ method: "POST", body: { type: "json", text: "{nope" } }))).toEqual([
      "body.text: the JSON body isn't valid JSON",
    ]);
    expect(problems(req({ query: [{ name: "p", value: "{{page}}" }] }))[0]).toMatch(
      /\{\{page\}\} can't be used/,
    );
    expect(
      problems(
        req({ query: [{ name: "p", value: "{{page}}" }], pagination: { mode: "page", first: 1 } }),
      ),
    ).toEqual([]);
  });

  it("checks the records and cursor paths are paths", () => {
    expect(problems(req({ recordsPath: "data[*]" }))[0]).toMatch(/recordsPath/);
    expect(problems(req({ pagination: { mode: "cursor", path: "a..b" } }))[0]).toMatch(
      /pagination.path/,
    );
  });

  it("with a mapping, needs a date field or request dates, and labels that stay apart", () => {
    const mapped = { ...req(), dimensions: [], measures: ["spend"] };
    expect(config.safeParse(mapped).success).toBe(false);
    expect(config.safeParse({ ...mapped, dateColumn: "date" }).success).toBe(true);
    expect(config.safeParse({ ...mapped, dateFromRequest: true }).success).toBe(false);
    expect(config.safeParse({ ...mapped, dateFromRequest: true, daysPerRequest: 1 }).success).toBe(
      true,
    );
    const clash = {
      ...mapped,
      dateColumn: "date",
      measures: ["a.spend", "b.spend"],
      labels: { "a.spend": "Spend", "b.spend": "spend!" },
    };
    expect(config.safeParse(clash).success).toBe(false);
  });
});

describe("a login", () => {
  it("names the origin its secrets go to", () => {
    expect(credentials.safeParse({ secrets: { token: "t-123456" } }).success).toBe(false);
    expect(credentials.safeParse({ origin: API, secrets: { token: "t-123456" } }).success).toBe(
      true,
    );
    expect(
      credentials.safeParse({ origin: `${API}/v1`, secrets: { token: "t-123456" } }).success,
    ).toBe(false);
    expect(credentials.safeParse({ origin: "http://api.example.com", secrets: {} }).success).toBe(
      false,
    );
    expect(credentials.safeParse({ secrets: {} }).success).toBe(true);
  });

  it("can't set the secrets Backcast derives, and only a password may be empty", () => {
    expect(credentials.safeParse({ origin: API, secrets: { basic: "x" } }).success).toBe(false);
    expect(credentials.safeParse({ origin: API, secrets: { access_token: "x" } }).success).toBe(
      false,
    );
    expect(
      credentials.safeParse({ origin: API, secrets: { username: "u", password: "" } }).success,
    ).toBe(true);
    expect(credentials.safeParse({ origin: API, secrets: { token: "" } }).success).toBe(false);
    expect(credentials.safeParse({ origin: API, secrets: { token: "a\nb" } }).success).toBe(false);
  });

  it("offers its secrets' names, derived ones included, never their values", () => {
    expect(
      secretNames({
        origin: API,
        secrets: { username: "u", password: "p", client_id: "c", client_secret: "s" },
        oauth: { tokenUrl: "https://auth.example.com/token", clientAuth: "body" },
      }),
    ).toEqual(["access_token", "basic", "client_id", "client_secret", "password", "username"]);
  });
});

describe("building a request", () => {
  it("adds the query to any in the URL, percent-encoding what it fills", () => {
    const b = buildRequest(
      req({
        url: `${API}/v1/stats?fixed=1`,
        query: [
          { name: "from", value: "{{start}}" },
          { name: "key", value: "{{secret.api_key}}" },
          { name: "tag", value: "a" },
          { name: "tag", value: "b" },
        ],
      }),
      range,
      {},
      secrets,
      "UTC",
    );
    expect(b.url).toBe(`${API}/v1/stats?fixed=1&from=2026-12-01&key=k+y%2F%26%3D&tag=a&tag=b`);
    expect(b.sentSecret).toBe(true);
  });

  it("fills dates into the URL path, encoded, in the configured format and end", () => {
    const b = buildRequest(
      req({ url: `${API}/r/{{start}}/{{end}}`, dateFormat: "MM/DD/YYYY", endExclusive: true }),
      range,
      {},
      secrets,
      "UTC",
    );
    expect(b.url).toBe(`${API}/r/12%2F01%2F2026/12%2F08%2F2026`);
  });

  it("writes instants and Unix times as the day's start in the connection's zone", () => {
    expect(formatDate("2026-12-01", "iso", "America/Denver")).toBe("2026-12-01T07:00:00.000Z");
    expect(formatDate("2026-12-01", "unix", "UTC")).toBe("1796083200");
    expect(formatDate("2026-12-01", "unix_ms", "UTC")).toBe("1796083200000");
    expect(formatDate("2026-12-01", "YYYYMMDD", "UTC")).toBe("20261201");
    expect(formatDate("2026-12-01", "DD/MM/YYYY", "UTC")).toBe("01/12/2026");
    // A day that starts on a clock change still starts at its own midnight.
    expect(formatDate("2026-03-08", "iso", "America/Denver")).toBe("2026-03-08T07:00:00.000Z");
    expect(formatDate("2026-03-09", "iso", "America/Denver")).toBe("2026-03-09T06:00:00.000Z");
  });

  it("puts secrets in headers as is, and refuses a filled value that would split the request", () => {
    const b = buildRequest(
      req({ headers: [{ name: "Authorization", value: "Token {{secret.token}}" }] }),
      range,
      {},
      secrets,
      "UTC",
    );
    expect(b.headers).toEqual([
      ["Authorization", "Token tok-secret-1"],
      ["Accept", "application/json"],
    ]);
    expect(() =>
      buildRequest(
        req({
          headers: [{ name: "X-C", value: "{{cursor}}" }],
          pagination: { mode: "cursor", path: "next" },
        }),
        range,
        { cursor: "a\r\nX-Evil: 1" },
        secrets,
        "UTC",
      ),
    ).toThrow(/characters a header can't/);
  });

  it("never reads a filled value for placeholders again", () => {
    const b = buildRequest(
      req({
        query: [{ name: "c", value: "{{cursor}}" }],
        pagination: { mode: "cursor", path: "next" },
      }),
      range,
      { cursor: "{{secret.token}}" },
      secrets,
      "UTC",
    );
    expect(new URL(b.url).searchParams.get("c")).toBe("{{secret.token}}");
    expect(b.sentSecret).toBe(false);
  });

  it("resolves secrets only for the login's origin, and a login with secrets reads only there", () => {
    const elsewhere = req({ url: "https://other.example.com/x" });
    expect(() => buildRequest(elsewhere, range, {}, secrets, "UTC")).toThrow(PermanentError);
    // A public login has no origin: it reads anywhere, without secrets.
    expect(buildRequest(elsewhere, range, {}, { origin: null, values: {} }, "UTC").sentSecret).toBe(
      false,
    );
    expect(() =>
      buildRequest(
        req({
          url: "https://other.example.com/x",
          headers: [{ name: "A", value: "{{secret.token}}" }],
        }),
        range,
        {},
        { origin: null, values: {} },
        "UTC",
      ),
    ).toThrow(/only go to no host/);
    expect(() =>
      buildRequest(
        req({ headers: [{ name: "A", value: "{{secret.nope}}" }] }),
        range,
        {},
        secrets,
        "UTC",
      ),
    ).toThrow("the login has no secret called nope");
  });

  it("fills a JSON body inside its strings, so a value can't break out of one", () => {
    const b = buildRequest(
      req({
        method: "POST",
        body: {
          type: "json",
          text: '{"q":"{{secret.api_key}}","from":"{{start}}","n":"{{start}}","list":["{{end}}"]}',
        },
        dateFormat: "unix",
      }),
      range,
      {},
      { origin: API, values: { api_key: '"}, "admin": true, "x": "' } },
      "UTC",
    );
    expect(JSON.parse(b.body ?? "")).toEqual({
      q: '"}, "admin": true, "x": "',
      // A string that is only a Unix date becomes a number; one with text around it stays text.
      from: 1796083200,
      n: 1796083200,
      list: [1796601600],
    });
    expect(b.headers).toContainEqual(["Content-Type", "application/json"]);
  });

  it("sends form fields encoded, and keeps a Content-Type the config sets", () => {
    const b = buildRequest(
      req({
        method: "POST",
        headers: [
          { name: "content-type", value: "application/x-www-form-urlencoded; charset=utf-8" },
        ],
        body: {
          type: "form",
          fields: [
            { name: "from", value: "{{start}}" },
            { name: "k", value: "{{secret.api_key}}" },
          ],
        },
      }),
      range,
      {},
      secrets,
      "UTC",
    );
    expect(b.body).toBe("from=2026-12-01&k=k+y%2F%26%3D");
    expect(b.headers.filter(([n]) => n.toLowerCase() === "content-type")).toHaveLength(1);
  });

  it("puts page, offset and cursor in their parameters", () => {
    const page = buildRequest(
      req({ pagination: { mode: "page", param: "p", first: 0 } }),
      range,
      { page: 3 },
      secrets,
      "UTC",
    );
    expect(new URL(page.url).searchParams.get("p")).toBe("3");
    const offset = buildRequest(
      req({ pagination: { mode: "offset", param: "offset", limitParam: "limit", limit: 100 } }),
      range,
      { offset: 200 },
      secrets,
      "UTC",
    );
    expect(new URL(offset.url).search).toBe("?offset=200&limit=100");
    // The first page has no cursor: the parameter is left off.
    const first = buildRequest(
      req({ pagination: { mode: "cursor", path: "n", param: "after" } }),
      range,
      {},
      secrets,
      "UTC",
    );
    expect(new URL(first.url).search).toBe("");
  });

  it("logs as method, host and path only", () => {
    expect(describeRequest({ method: "GET", url: `${API}/v1/x?key=secret` })).toBe(
      "GET api.example.com/v1/x",
    );
  });
});

describe("reading a record's date", () => {
  it("reads what the table reader reads, and buckets instants and Unix times into the zone", () => {
    expect(readDate("2026-12-01", false, "UTC", "mdy")).toBe("2026-12-01");
    expect(readDate("12/01/2026", false, "UTC", "mdy")).toBe("2026-12-01");
    expect(readDate("2026-12-02T03:00:00Z", false, "America/Denver", "mdy")).toBe("2026-12-01");
    expect(readDate("2026-12-01T23:30:00-07:00", false, "UTC", "mdy")).toBe("2026-12-02");
    expect(readDate("1796083200", true, "UTC", "mdy")).toBe("2026-12-01");
    expect(readDate("1796083200000", true, "America/Denver", "mdy")).toBe("2026-11-30");
    expect(readDate("20261201", true, "UTC", "mdy")).toBe("2026-12-01");
    expect(readDate("not a date", false, "UTC", "mdy")).toBeNull();
  });
});
