import {
  AccessDeniedError,
  PermanentError,
  ReauthRequiredError,
  runSync,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import type { TableRow } from "@backcast/connector-csv";
import { describe, expect, it } from "vitest";
import {
  config as configSchema,
  connector,
  REQUEST_DEFAULTS,
  requestId,
  testRequest,
  type Config,
  type Credentials,
} from "../src/index.ts";
import { ACCESS, API, AUTH, BASIC, CLIENT, fakeApi, TOKEN, type ApiLog } from "./fixtures/api.ts";

const TODAY = "2026-12-07";

const bearer: Credentials = { origin: API, auth: "bearer", secrets: { token: TOKEN } };

const base: Config = {
  ...REQUEST_DEFAULTS,
  url: `${API}/v1/daily`,
  headers: [{ name: "Authorization", value: "Bearer {{secret.token}}" }],
  query: [
    { name: "start", value: "{{start}}" },
    { name: "end", value: "{{end}}" },
  ],
  pagination: { mode: "page", param: "page", first: 1 },
  recordsPath: "data.rows",
  dateColumn: "date",
  dimensions: ["campaign.name"],
  measures: ["metrics.spend", "metrics.clicks"],
  labels: { "campaign.name": "Campaign", "metrics.spend": "Spend", "metrics.clicks": "Clicks" },
};

const context = (
  config: Partial<Config> = {},
  credentials: Credentials = bearer,
  log: ApiLog = { requests: [] },
) =>
  testContext({
    config: configSchema.parse({ ...base, ...config }),
    credentials,
    http: fakeApi(log),
    accountTimeZone: "America/Denver",
  });

describeConnectorContract(connector, { today: TODAY, context: () => context() });

const sync = async (ctx = context()) => {
  const dest = new MemoryDestination();
  const result = await runSync(connector, "table_daily", ctx, dest, {
    today: TODAY,
    mode: "incremental",
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  const rows = dest.rows(ctx.connectionId, "table_daily") as TableRow[];
  return { result, rows, logs: ctx.logs };
};

const day = (rows: TableRow[], date: string) =>
  rows
    .filter((r) => r.date === date)
    .map((r) => [r.dimensions.Campaign, r.measures.Spend, r.measures.Clicks]);

describe("the HTTP request stream", () => {
  it("reads the last 30 days, page after page, under each field's label", async () => {
    const log: ApiLog = { requests: [] };
    const { result, rows } = await sync(context({}, bearer, log));
    expect(result.error).toBeUndefined();
    expect(result.windows.map((w) => w.window)).toEqual([{ from: "2026-11-08", to: "2026-12-07" }]);
    expect(rows).toHaveLength(60);
    // 2026-12-01 is day 334: spend 10 + 334 % 7 (5), clicks 3 * (334 % 5) (12).
    expect(day(rows, "2026-12-01")).toEqual([
      ["Spring Radio", "15.05", "12"],
      ["Print Insert", "15.15", "13"],
    ]);
    // 60 records at five a page, then the empty page that ends it.
    expect(log.requests).toHaveLength(13);
    const first = new URL(log.requests[0]?.url ?? "");
    expect(first.searchParams.get("start")).toBe("2026-11-08");
    expect(first.searchParams.get("end")).toBe("2026-12-07");
    expect(first.searchParams.get("page")).toBe("1");
    expect(log.requests[0]?.headers.get("accept")).toBe("application/json");
  });

  it("splits the window into requests of at most the configured days", async () => {
    const log: ApiLog = { requests: [] };
    const { rows } = await sync(
      context({ daysPerRequest: 7, pagination: { mode: "none" } }, bearer, log),
    );
    // Five requests (7, 7, 7, 7, 2 days); without paging, each reads only its first five records.
    const starts = log.requests.map((r) => new URL(r.url).searchParams.get("start"));
    expect(starts).toEqual(["2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29", "2026-12-06"]);
    expect(new URL(log.requests[4]?.url ?? "").searchParams.get("end")).toBe("2026-12-07");
    expect(rows.length).toBe(4 * 5 + 4);
  });

  it("skips days before the earliest date", async () => {
    const log: ApiLog = { requests: [] };
    const { rows } = await sync(context({ earliestDate: "2026-12-05" }, bearer, log));
    expect(new URL(log.requests[0]?.url ?? "").searchParams.get("start")).toBe("2026-12-05");
    expect(new Set(rows.map((r) => r.date))).toEqual(
      new Set(["2026-12-05", "2026-12-06", "2026-12-07"]),
    );
  });

  it("follows a cursor from the response, with instants bucketed into the zone", async () => {
    const { rows, result } = await sync(
      context({
        url: `${API}/v1/cursor`,
        pagination: { mode: "cursor", path: "meta.next", param: "after" },
        recordsPath: "items",
      }),
    );
    expect(result.error).toBeUndefined();
    // Noon UTC is the same morning in Denver.
    expect(day(rows, "2026-12-01")).toEqual([
      ["Spring Radio", "15.05", "12"],
      ["Print Insert", "15.15", "13"],
    ]);
    expect(rows).toHaveLength(60);
  });

  it("follows the Link header's next page, reading Unix times", async () => {
    const { rows, result } = await sync(
      context({
        url: `${API}/v1/linked`,
        pagination: { mode: "next_url", from: "link" },
        recordsPath: "",
      }),
    );
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(60);
    expect(day(rows, "2026-11-08")).toHaveLength(2);
  });

  it("posts a JSON body with dates and the offset filled inside its strings", async () => {
    const log: ApiLog = { requests: [] };
    const { rows, result } = await sync(
      context(
        {
          method: "POST",
          url: `${API}/v1/report`,
          query: [],
          body: {
            type: "json",
            text: '{"range":{"from":"{{start}}","to":"{{end}}"},"offset":"{{offset}}","limit":10,"note":"a {{start}} b"}',
          },
          pagination: { mode: "offset", limit: 10 },
          recordsPath: "results[0].items",
        },
        bearer,
        log,
      ),
    );
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(60);
    const sent = (await log.requests[1]?.json()) as Record<string, unknown>;
    expect(sent).toEqual({
      range: { from: "2026-11-08", to: "2026-12-07" },
      offset: 10,
      limit: 10,
      note: "a 2026-11-08 b",
    });
    expect(log.requests[0]?.headers.get("content-type")).toBe("application/json");
  });

  it("dates each record by its request when the API sends a day's totals with no date", async () => {
    const { rows, result } = await sync(
      context({
        url: `${API}/v1/totals`,
        query: [{ name: "start", value: "{{start}}" }],
        daysPerRequest: 1,
        pagination: { mode: "none" },
        recordsPath: "totals",
        dateColumn: undefined,
        dateFromRequest: true,
        dimensions: [],
        measures: ["spend"],
        labels: {},
      }),
    );
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(30);
    expect(rows.find((r) => r.date === "2026-12-01")?.measures).toEqual({ spend: "30.2" });
  });

  it("sends Basic auth from a username and password", async () => {
    const { result, rows } = await sync(
      context(
        { headers: [{ name: "Authorization", value: "{{secret.basic}}" }] },
        { origin: API, auth: "basic", secrets: BASIC },
      ),
    );
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(60);
  });

  it("gets a client credentials token for the read, and never logs it", async () => {
    const log: ApiLog = { requests: [] };
    const login: Credentials = {
      origin: API,
      auth: "oauth2",
      secrets: CLIENT,
      oauth: { tokenUrl: `${AUTH}/oauth/token`, clientAuth: "basic", scope: "reports" },
    };
    const ctx = context(
      { headers: [{ name: "Authorization", value: "Bearer {{secret.access_token}}" }] },
      login,
      log,
    );
    const { result, rows, logs } = await sync(ctx);
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(60);
    // One token for the read, then the pages.
    expect(log.requests.filter((r) => r.url.startsWith(AUTH))).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain(ACCESS);
    expect(JSON.stringify(logs)).not.toContain(CLIENT.client_secret);
  });

  it("marks the login for a new secret when the API refuses one", async () => {
    const { result } = await sync(
      context({}, { ...bearer, secrets: { token: "fixture-token-wrong" } }),
    );
    expect(result.error).toBeInstanceOf(ReauthRequiredError);
  });

  it("calls a 401 without a secret this request's, never the login's", async () => {
    const { result } = await sync(context({ headers: [] }, { secrets: {} }));
    expect(result.error).toBeInstanceOf(AccessDeniedError);
  });

  it("refuses a records path that leads nowhere, so an error body can't read as no records", async () => {
    const { result } = await sync(context({ recordsPath: "data.missing" }));
    expect(result.error).toBeInstanceOf(PermanentError);
    expect((result.error as Error).message).toMatch(/records path/);
  });

  it("logs each request as its method, host and path, never its query or headers", async () => {
    const { logs } = await sync();
    const lines = logs.filter((l) => l.message === "http request");
    expect(lines[0]?.fields).toEqual({
      request: "GET api.example.com/v1/daily",
      status: 200,
      bytes: expect.any(Number),
    });
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
    expect(JSON.stringify(logs)).not.toContain("start=");
  });

  it("redacts a secret the API echoes into a text value, and counts the rows", async () => {
    const echo = async () =>
      new Response(JSON.stringify({ rows: [{ date: "2026-12-01", q: `key=${TOKEN}`, n: 1 }] }), {
        headers: { "Content-Type": "application/json" },
      });
    const ctx = testContext({
      config: configSchema.parse({
        ...base,
        pagination: { mode: "none" },
        recordsPath: "rows",
        dimensions: ["q"],
        measures: ["n"],
        labels: {},
      }),
      credentials: bearer,
      http: echo,
    });
    const { rows, logs } = await sync(ctx);
    expect(rows.map((r) => r.dimensions.q)).toEqual(["key=[redacted]"]);
    expect(JSON.stringify(rows)).not.toContain(TOKEN);
    expect(logs).toContainEqual({
      message: "http rows with a secret in a text value redacted",
      fields: { rows: 1 },
    });
  });
});

describe("the connection", () => {
  it("checks the mapped fields against a week of records", async () => {
    expect(await connector.check(context())).toEqual({ ok: true });
    expect(await connector.check(context({ measures: ["metrics.cost"] }))).toEqual({
      ok: false,
      reason: "the response has no field metrics.cost",
    });
  });

  it("is named by its URL and keeps the zone the team chose", async () => {
    const ctx = context({ timeZone: "Europe/Berlin" });
    await expect(connector.describeAccount?.(ctx)).resolves.toEqual({
      id: requestId(ctx.config),
      name: "api.example.com/v1/daily",
      timeZone: "Europe/Berlin",
      currency: null,
    });
  });

  it("is a different connection for a different report on the same endpoint", () => {
    const a = requestId(base);
    expect(a).toMatch(/^api\.example\.com\/v1\/daily#[0-9a-f]{12}$/);
    expect(requestId({ ...base, query: [{ name: "report", value: "b" }] })).not.toBe(a);
    // Headers carry the login, not the report.
    expect(requestId({ ...base, headers: [] } as Config)).toBe(a);
  });
});

describe("the test request", () => {
  const deps = (log: ApiLog = { requests: [] }) => ({
    http: fakeApi(log),
    signal: new AbortController().signal,
    log: () => {},
  });

  it("shows the first page: status, size, records, a next page, and the fields with samples", async () => {
    const log: ApiLog = { requests: [] };
    const result = await testRequest(base, bearer, "America/Denver", deps(log), {
      now: () => new Date("2026-12-07T18:00:00Z"),
    });
    expect(log.requests).toHaveLength(1);
    expect(new URL(log.requests[0]?.url ?? "").searchParams.get("start")).toBe("2026-11-30");
    expect(result).toMatchObject({
      status: 200,
      contentType: "application/json",
      records: 5,
      nextPage: true,
      problem: null,
    });
    expect(result.columns.map((c) => c.field)).toEqual([
      "date",
      "campaign.name",
      "campaign.id",
      "metrics.spend",
      "metrics.clicks",
    ]);
    expect(result.columns[0]).toMatchObject({ filled: 5, dates: 5 });
    expect(result.columns[3]).toMatchObject({ filled: 5, numbers: 5 });
    expect(result.sample[0]).toContainEqual({ field: "metrics.spend", value: "14.05" });
    expect(result.mapped).toBeNull();
  });

  it("shows the rows a mapping makes, with what it left out", async () => {
    const result = await testRequest(base, bearer, "America/Denver", deps(), {
      range: { from: "2026-12-01", to: "2026-12-01" },
      mapping: base,
    });
    expect(result.mapped).toEqual({
      rows: [
        {
          date: "2026-12-01",
          dimensions: { Campaign: "Spring Radio" },
          measures: { Spend: "15.05", Clicks: "12" },
        },
        {
          date: "2026-12-01",
          dimensions: { Campaign: "Print Insert" },
          measures: { Spend: "15.15", Clicks: "13" },
        },
      ],
      undated: 0,
      outside: 0,
      unreadable: 0,
    });
  });

  it("shows a status that isn't success, with the start of the body, and never the secret", async () => {
    const echo = async () => new Response(`bad key ${TOKEN}`, { status: 400 });
    const result = await testRequest(base, bearer, "UTC", { ...deps(), http: echo });
    expect(result).toMatchObject({ status: 400, records: null, problem: `${API} answered 400` });
    expect(result.excerpt).toBe("bad key [redacted]");
    expect(result.redacted).toBe(1);
  });

  it("says when the body isn't JSON or the path leads nowhere", async () => {
    const html = async () =>
      new Response("<html>login</html>", { headers: { "Content-Type": "text/html" } });
    expect((await testRequest(base, bearer, "UTC", { ...deps(), http: html })).problem).toBe(
      "the response isn't JSON",
    );
    const wrong = await testRequest({ ...base, recordsPath: "data" }, bearer, "UTC", deps());
    expect(wrong.problem).toBe(
      "the records path doesn't lead to a list of records in the response",
    );
  });
});

describe("secrets the API echoes", () => {
  const deps = (http: (r: Request) => Promise<Response>) => ({
    http,
    signal: new AbortController().signal,
    log: () => {},
  });

  it("are redacted before the excerpt is cut, so none of a secret straddling the cut shows", async () => {
    // The token starts at character 496: a cut at 500 before redacting would keep "fixt".
    const body = `${"x".repeat(496)}${TOKEN} and more`;
    const echo = async () => new Response(body, { status: 400 });
    const result = await testRequest(base, bearer, "UTC", deps(echo));
    expect(result.excerpt).not.toContain("fixt");
    expect(result.excerpt?.startsWith(`${"x".repeat(496)}[red`)).toBe(true);
  });

  it("are found however a JSON body escapes them", async () => {
    const slashed: Credentials = {
      origin: API,
      auth: "bearer",
      secrets: { token: "tok/en&<more>" },
    };
    const php = JSON.stringify({ error: "bad tok/en&<more>" }).replaceAll("/", "\\/");
    const go = JSON.stringify({ error: "bad tok/en&<more>" })
      .replaceAll("&", "\\u0026")
      .replaceAll("<", "\\u003c")
      .replaceAll(">", "\\u003e");
    for (const text of [php, go, "q=tok%2fen%26%3cmore%3e"]) {
      const echo = async () => new Response(text, { status: 400 });
      const result = await testRequest(base, slashed, "UTC", deps(echo));
      expect(result.excerpt, text).not.toContain("tok");
    }
  });

  it("never land as a metric: a value holding a secret is no data, and counted", async () => {
    const numeric: Credentials = { origin: API, auth: "bearer", secrets: { token: "0012345" } };
    const echo = async () =>
      new Response(JSON.stringify({ rows: [{ date: "2026-12-01", n: "0012345", m: 2 }] }), {
        headers: { "Content-Type": "application/json" },
      });
    const ctx = testContext({
      config: configSchema.parse({
        ...base,
        pagination: { mode: "none" },
        recordsPath: "rows",
        dimensions: [],
        measures: ["n", "m"],
        labels: {},
      }),
      credentials: numeric,
      http: echo,
    });
    const { rows, logs } = await sync(ctx);
    expect(rows.map((r) => r.measures)).toEqual([{ n: null, m: "2" }]);
    expect(logs).toContainEqual({
      message: "http metric values with a secret left out",
      fields: { values: 1 },
    });
  });
});
