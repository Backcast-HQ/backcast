import {
  AccessDeniedError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  addDecimal,
  chunkMetrics,
  classifyGoogleError,
  cleanPath,
  connector,
  DAILY_CAP,
  FOLDED,
  foldTail,
  mergeGroups,
  nextPacificMidnight,
  periodDate,
  retryAfterSeconds,
  toDecimal,
} from "../src/index.ts";
import type { GoogleCredentials } from "../src/google.ts";
import { BASE_METRICS } from "../src/measures.ts";
import { readReport } from "../src/report.ts";
import errors from "./fixtures/errors.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

const URL_ = "https://analyticsdata.googleapis.com/v1beta/properties/42:runReport";
const credentials: GoogleCredentials = {
  clientId: "fixture-client-id",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-token",
  accessToken: "fixture-access-token",
};

/** A report response with one row per channel, carrying whichever metrics were asked for. */
function respond(
  metrics: readonly string[],
  rows: { date: string; channel: string; values: Record<string, string> }[],
  extra: Record<string, unknown> = {},
) {
  return {
    dimensionHeaders: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }],
    metricHeaders: metrics.map((name) => ({ name, type: "TYPE_INTEGER" })),
    rows: rows.map((r) => ({
      dimensionValues: [{ value: r.date }, { value: r.channel }],
      metricValues: metrics.map((m) => ({ value: r.values[m] ?? "0" })),
    })),
    rowCount: rows.length,
    ...extra,
  };
}

function ctx(exchanges: Exchange[]) {
  const { http, requests } = replay(exchanges);
  const c = testContext({ config: { propertyId: "42" }, credentials, http });
  return { ctx: c, requests };
}

const ELEVEN = [
  "sessions",
  "engagedSessions",
  "screenPageViews",
  "keyEvents",
  "totalRevenue",
  "userEngagementDuration",
  "totalUsers",
  "newUsers",
  "activeUsers",
  "eventCount",
  "bounces",
];

describe("chunkMetrics", () => {
  it("keeps ten metrics in one request", () => {
    expect(chunkMetrics(ELEVEN.slice(0, 10))).toEqual([ELEVEN.slice(0, 10)]);
  });

  it("splits eleven into ten and one, in order", () => {
    expect(chunkMetrics(ELEVEN)).toEqual([ELEVEN.slice(0, 10), ELEVEN.slice(10)]);
  });
});

describe("readReport", () => {
  const spec = { dimensions: ["sessionDefaultChannelGroup"], metrics: ELEVEN };
  const window = { from: "2026-11-01", to: "2026-11-02" };

  it("splits eleven metrics into two requests and joins each row back together", async () => {
    // A distinct value per metric, so a mis-joined row shows.
    const values = Object.fromEntries(ELEVEN.map((m, i) => [m, String(i + 1)]));
    const row = { date: "20261101", channel: "Organic Search", values };
    const { ctx: c, requests } = ctx([
      {
        request: {
          method: "POST",
          url: URL_,
          body: { metrics: ELEVEN.slice(0, 10).map((name) => ({ name })) },
        },
        response: { body: respond(ELEVEN.slice(0, 10), [row]) },
      },
      {
        request: { method: "POST", url: URL_, body: { metrics: [{ name: "bounces" }] } },
        response: { body: respond(["bounces"], [row]) },
      },
    ]);
    const report = await readReport(c, "42", spec, window);
    expect(requests).toHaveLength(2);
    // Both requests carry the same dimensions, or their rows couldn't be joined.
    const dims = requests.map((r) => (r.body as { dimensions: unknown }).dimensions);
    expect(dims[1]).toEqual(dims[0]);
    expect(report.rows).toEqual([
      {
        date: "2026-11-01",
        dimensions: { sessionDefaultChannelGroup: "Organic Search" },
        metrics: values,
      },
    ]);
  });

  it("fills a metric with zero when GA4 leaves the row out of one request", async () => {
    const row = { date: "20261101", channel: "Direct", values: { sessions: "120" } };
    const { ctx: c } = ctx([
      {
        request: {
          method: "POST",
          url: URL_,
          body: { metrics: ELEVEN.slice(0, 10).map((name) => ({ name })) },
        },
        response: { body: respond(ELEVEN.slice(0, 10), [row]) },
      },
      {
        request: { method: "POST", url: URL_, body: { metrics: [{ name: "bounces" }] } },
        response: { body: { metricHeaders: [{ name: "bounces" }], rowCount: 0 } },
      },
    ]);
    const report = await readReport(c, "42", spec, window);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]?.metrics.bounces).toBe("0");
    expect(report.rows[0]?.metrics.sessions).toBe("120");
  });

  it("pages with offset until it has rowCount rows", async () => {
    const page = (offset: string, dates: string[]) => ({
      request: { method: "POST", url: URL_, body: { offset } },
      response: {
        body: {
          ...respond(
            ["sessions"],
            dates.map((date) => ({ date, channel: "Direct", values: { sessions: "1" } })),
          ),
          rowCount: 3,
        },
      },
    });
    const { ctx: c, requests } = ctx([
      page("0", ["20261101", "20261102"]),
      page("2", ["20261103"]),
    ]);
    const report = await readReport(
      c,
      "42",
      { dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions"] },
      { from: "2026-11-01", to: "2026-11-03" },
    );
    expect(requests.map((r) => (r.body as { offset: string }).offset)).toEqual(["0", "2"]);
    expect(report.rows.map((r) => r.date)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
  });

  it("orders every page the same way, so offsets neither repeat nor skip rows", async () => {
    const { ctx: c, requests } = ctx([
      { request: { method: "POST", url: URL_ }, response: { body: { rowCount: 0 } } },
    ]);
    await readReport(
      c,
      "42",
      { dimensions: ["sessionDefaultChannelGroup", "sessionSource"], metrics: ["sessions"] },
      { from: "2026-11-01", to: "2026-11-01" },
    );
    expect((requests[0]?.body as { orderBys: unknown }).orderBys).toEqual([
      { dimension: { dimensionName: "date" } },
      { dimension: { dimensionName: "sessionDefaultChannelGroup" } },
      { dimension: { dimensionName: "sessionSource" } },
    ]);
  });

  it("reads the sampling, thresholding and (other) flags", async () => {
    const { ctx: c } = ctx([
      {
        request: { method: "POST", url: URL_ },
        response: {
          body: respond(["sessions"], [], {
            metadata: {
              currencyCode: "EUR",
              timeZone: "Europe/Berlin",
              subjectToThresholding: true,
              dataLossFromOtherRow: true,
              samplingMetadatas: [{ samplesReadCount: "1000", samplingSpaceSize: "5000" }],
            },
          }),
        },
      },
    ]);
    const report = await readReport(
      c,
      "42",
      { dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions"] },
      { from: "2026-11-01", to: "2026-11-01" },
    );
    expect(report).toMatchObject({
      currencyCode: "EUR",
      timeZone: "Europe/Berlin",
      sampled: true,
      thresholded: true,
      otherRow: true,
    });
  });
});

describe("the sessions stream", () => {
  const stream = connector.streams.find((s) => s.name === "sessions_by_channel_daily");
  if (!stream) throw new Error("no sessions stream");
  const meta = { currencyCode: "USD", timeZone: "UTC" };

  it("stops when the property's time zone no longer matches the connection's", async () => {
    const { ctx: c } = ctx([
      {
        request: { method: "POST", url: URL_ },
        response: {
          body: { rowCount: 0, metadata: { currencyCode: "USD", timeZone: "Europe/London" } },
        },
      },
    ]);
    await expect(
      stream.read(c, {
        window: { from: "2026-11-01", to: "2026-11-01" },
        mode: "incremental",
        state: null,
      }),
    ).rejects.toThrow(/Europe\/London.*UTC/);
  });

  it("reads a sampled window again one day at a time", async () => {
    const rest = BASE_METRICS.slice(1, 10).map((name) => ({ name }));
    const day = (date: string) => ({
      request: {
        method: "POST",
        url: URL_,
        // The first of the two metric groups; the second has no rows.
        body: {
          dateRanges: [{ startDate: date, endDate: date }],
          metrics: [{ name: "sessions" }, ...rest],
        },
      },
      response: {
        body: {
          dimensionHeaders: [
            "date",
            "sessionDefaultChannelGroup",
            "sessionSource",
            "sessionMedium",
          ].map((name) => ({ name })),
          metricHeaders: [{ name: "sessions" }],
          rows: [
            {
              dimensionValues: [
                { value: date.replaceAll("-", "") },
                { value: "Direct" },
                { value: "(direct)" },
                { value: "" },
              ],
              metricValues: [{ value: "10" }],
            },
          ],
          rowCount: 1,
          metadata: meta,
        },
      },
    });
    const { ctx: c, requests } = ctx([
      {
        request: {
          method: "POST",
          url: URL_,
          body: { dateRanges: [{ startDate: "2026-11-01", endDate: "2026-11-02" }] },
        },
        response: {
          body: {
            rowCount: 0,
            metadata: { ...meta, samplingMetadatas: [{ samplesReadCount: "1" }] },
          },
        },
      },
      day("2026-11-01"),
      day("2026-11-02"),
      {
        request: { method: "POST", url: URL_ },
        response: { body: { rowCount: 0, metadata: meta } },
      },
    ]);
    const result = await stream.read(c, {
      window: { from: "2026-11-01", to: "2026-11-02" },
      mode: "incremental",
      state: null,
    });
    // Two metric groups each time: the window, then each day.
    expect(requests).toHaveLength(6);
    expect(result.rows).toMatchObject([
      { date: "2026-11-01", medium: "(not set)", sessions: 10, keyEvents: "0" },
      { date: "2026-11-02", medium: "(not set)", sessions: 10, keyEvents: "0" },
    ]);
    expect(c.logs.map((l) => l.message)).toContain("ga4 report sampled; reading one day at a time");
  });
});

describe("mergeGroups", () => {
  it("sums two rows that collide once an empty value reads (not set)", () => {
    const spec = { dimensions: ["sessionMedium"], metrics: ["sessions", "totalRevenue"] };
    const row = (sessions: string, totalRevenue: string) => ({
      date: "2026-11-01",
      dimensions: { sessionMedium: "(not set)" },
      metrics: { sessions, totalRevenue },
    });
    expect(mergeGroups([[row("2", "10.10"), row("3", "0.205")]], spec)).toEqual([
      row("5", "10.305"),
    ]);
  });
});

describe("toDecimal", () => {
  it.each([
    ["123", "123"],
    ["0", "0"],
    ["845.50", "845.5"],
    ["-35.25", "-35.25"],
    ["1.5E7", "15000000"],
    ["2.5e-3", "0.0025"],
    ["3.3333333333333335", "3.3333333333333335"],
    ["-0.0", "0"],
  ])("reads %s as %s", (input, out) => {
    expect(toDecimal(input)).toBe(out);
  });

  it("refuses a value that isn't a number", () => {
    expect(() => toDecimal("NaN")).toThrow(PermanentError);
  });
});

describe("addDecimal", () => {
  it.each([
    ["0.1", "0.2", "0.3"],
    ["10", "-10.5", "-0.5"],
    ["-1.25", "-1.75", "-3"],
    ["999999999999.999999", "0.000001", "1000000000000"],
  ])("%s + %s = %s", (a, b, sum) => {
    expect(addDecimal(a, b)).toBe(sum);
  });
});

describe("classifyGoogleError", () => {
  const now = new Date("2026-12-07T20:30:00.000Z");
  const classify = (name: keyof typeof errors, retryAfter: string | null = null) => {
    const e = errors[name];
    return classifyGoogleError(e.status, JSON.stringify(e.body), "GA4 runReport", retryAfter, now);
  };

  it("needs a new sign-in only when the login itself fails", () => {
    expect(classify("unauthenticated")).toBeInstanceOf(ReauthRequiredError);
    expect(classify("scopeInsufficient")).toBeInstanceOf(ReauthRequiredError);
  });

  it("treats a property this login can't read as access denied, not reauth", () => {
    expect(classify("permissionDenied")).toBeInstanceOf(AccessDeniedError);
    expect(classifyGoogleError(404, "", "GA4 property")).toBeInstanceOf(AccessDeniedError);
  });

  it("treats a disabled API or a bad request as permanent", () => {
    expect(classify("serviceDisabled")).toBeInstanceOf(PermanentError);
    expect(classify("invalidArgument")).toBeInstanceOf(PermanentError);
    expect(classify("invalidArgument").message).toMatch(/limited to 10 metrics/);
  });

  it("stops on the property's daily tokens until midnight Pacific", () => {
    const error = classify("quotaPerDay");
    expect(error).toBeInstanceOf(QuotaExhaustedError);
    expect(error).toMatchObject({ scope: "account", resetsAt: "2026-12-08T08:00:00.000Z" });
  });

  it("stops on the hourly tokens until the next hour", () => {
    expect(classify("quotaPerHour")).toMatchObject({
      scope: "account",
      resetsAt: "2026-12-07T21:00:00.000Z",
    });
  });

  it("retries too many concurrent requests", () => {
    const error = classify("concurrent", "7");
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterSeconds: 7 });
  });

  it("retries a server error", () => {
    expect(classify("backendError")).toBeInstanceOf(TransientError);
  });
});

describe("nextPacificMidnight", () => {
  it("is 08:00 UTC in winter and 07:00 UTC in summer", () => {
    expect(nextPacificMidnight(new Date("2026-12-07T07:59:00Z"))).toBe("2026-12-07T08:00:00.000Z");
    expect(nextPacificMidnight(new Date("2026-12-07T08:00:00Z"))).toBe("2026-12-08T08:00:00.000Z");
    expect(nextPacificMidnight(new Date("2026-07-01T12:00:00Z"))).toBe("2026-07-02T07:00:00.000Z");
  });

  it("crosses into daylight saving time", () => {
    // March 8, 2026 is the spring-forward day: midnight is still PST.
    expect(nextPacificMidnight(new Date("2026-03-07T20:00:00Z"))).toBe("2026-03-08T08:00:00.000Z");
    expect(nextPacificMidnight(new Date("2026-03-08T20:00:00Z"))).toBe("2026-03-09T07:00:00.000Z");
  });
});

describe("refresh", () => {
  it("needs a new sign-in when Google refuses the refresh token", async () => {
    const { http } = replay([
      {
        request: { method: "POST", url: "https://oauth2.googleapis.com/token" },
        response: {
          status: 400,
          body: { error: "invalid_grant", error_description: "Token has been expired or revoked." },
        },
      },
    ]);
    const refresh = connector.refresh;
    if (!refresh) throw new Error("no refresh hook");
    await expect(
      refresh({
        loginId: "l",
        credentials,
        http,
        log: () => {},
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("retries when the token endpoint is throttled or slow", async () => {
    const refresh = connector.refresh;
    if (!refresh) throw new Error("no refresh hook");
    for (const [status, type] of [
      [429, RateLimitedError],
      [408, TransientError],
      [503, TransientError],
    ] as const) {
      const { http } = replay([
        {
          request: { method: "POST", url: "https://oauth2.googleapis.com/token" },
          response: { status, headers: { "retry-after": "30" }, body: {} },
        },
      ]);
      const signal = new AbortController().signal;
      await expect(
        refresh({ loginId: "l", credentials, http, log: () => {}, signal }),
      ).rejects.toBeInstanceOf(type);
    }
  });
});

describe("retryAfterSeconds", () => {
  const now = new Date("2026-12-07T20:59:30.000Z");
  it("reads seconds or an HTTP date, and nothing else", () => {
    expect(retryAfterSeconds("7", now)).toBe(7);
    expect(retryAfterSeconds("Mon, 07 Dec 2026 21:00:00 GMT", now)).toBe(30);
    expect(retryAfterSeconds("", now)).toBeUndefined();
    expect(retryAfterSeconds(" ", now)).toBeUndefined();
    expect(retryAfterSeconds(null, now)).toBeUndefined();
    expect(retryAfterSeconds("soon", now)).toBeUndefined();
  });
});

describe("cleanPath", () => {
  it("drops a query string and a fragment, and names an empty path (not set)", () => {
    expect(cleanPath("/products/mug?email=someone@example.com")).toBe("/products/mug");
    expect(cleanPath("/cart#top")).toBe("/cart");
    expect(cleanPath("  ")).toBe("(not set)");
    expect(cleanPath("?utm_source=x")).toBe("(not set)");
    expect(cleanPath(`/${"a".repeat(600)}`)).toHaveLength(500);
  });

  it("never keeps a token or a customer's id from the path itself", () => {
    expect(
      cleanPath("/account/reset/7012345678901/0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d-1700000000"),
    ).toBe("/account/reset/:id/:id");
    expect(cleanPath("/account/activate/7012345678901/f00dbabe1234")).toBe(
      "/account/activate/:id/:id",
    );
    expect(cleanPath("/60123456789/orders/9b2f0e4c1d7a8b3e5f6a7c8d9e0f1a2b")).toBe(
      "/:id/orders/:id",
    );
    expect(cleanPath("/checkouts/cn/Z2NwLXVzLWNlbnRyYWwxOjAxSjk4/information")).toBe(
      "/checkouts/cn/:id/information",
    );
    expect(cleanPath("/checkouts/c/a1b2c3d4e5/thank_you")).toBe("/checkouts/c/:id/thank_you");
    expect(cleanPath("/account/login/multipass/eyJhbGciOiJIUzI1NiJ9abcDEFghiJKLmnoPQR")).toBe(
      "/account/login/multipass/:id",
    );
    expect(cleanPath("/gift_cards/abcdefabcdefabcdef")).toBe("/gift_cards/:id");
    expect(cleanPath("/discount/WELCOME-JANE")).toBe("/discount/:id");
    expect(cleanPath("/checkouts/cn/AbCdEfGhIjKlMnOp")).toBe("/checkouts/cn/:id");
    // Page names stay, numbers in them included.
    expect(cleanPath("/products/summer-tee-2026")).toBe("/products/summer-tee-2026");
    expect(cleanPath("/account/orders")).toBe("/account/orders");
    expect(cleanPath("/collections/all")).toBe("/collections/all");
  });
});

describe("foldTail", () => {
  const row = (date: string, page: string, channel: string, views: string) => ({
    date,
    dimensions: { pagePath: page, sessionDefaultChannelGroup: channel },
    metrics: { screenPageViews: views, keyEvents: "0.5" },
  });

  it("keeps each day's most viewed rows and folds the rest per channel group", () => {
    const out = foldTail(
      [
        row("2026-12-01", "/a", "Direct", "10"),
        row("2026-12-01", "/b", "Direct", "30"),
        row("2026-12-01", "/c", "Direct", "20"),
        row("2026-12-01", "/d", "Email", "1"),
        row("2026-12-01", FOLDED, "Direct", "5"),
        row("2026-12-02", "/a", "Direct", "7"),
      ],
      "pagePath",
      "screenPageViews",
      2,
    );
    expect(
      out.map((r) => [
        r.date,
        r.dimensions.pagePath,
        r.dimensions.sessionDefaultChannelGroup,
        r.folded,
        r.metrics.screenPageViews,
        r.metrics.keyEvents,
      ]),
    ).toEqual([
      ["2026-12-01", "/b", "Direct", false, "30", "0.5"],
      ["2026-12-01", "/c", "Direct", false, "20", "0.5"],
      // /a and GA4's own (other) row, summed exactly.
      ["2026-12-01", FOLDED, "Direct", true, "15", "1"],
      ["2026-12-01", FOLDED, "Email", true, "1", "0.5"],
      ["2026-12-02", "/a", "Direct", false, "7", "0.5"],
    ]);
  });

  it("folds several dimensions at once, as an item's id, name, brand and category", () => {
    const item = (id: string, viewed: string) => ({
      date: "2026-12-01",
      dimensions: { itemId: id, itemName: `name ${id}`, itemBrand: "b", itemCategory: "c" },
      metrics: { itemsViewed: viewed },
    });
    const dims = ["itemId", "itemName", "itemBrand", "itemCategory"];
    const out = foldTail([item("a", "5"), item("b", "3"), item("c", "1")], dims, "itemsViewed", 1);
    expect(out.map((r) => [r.dimensions, r.folded, r.metrics.itemsViewed])).toEqual([
      [item("a", "5").dimensions, false, "5"],
      [{ itemId: FOLDED, itemName: FOLDED, itemBrand: FOLDED, itemCategory: FOLDED }, true, "4"],
    ]);
  });

  it("keeps every row of a day under the cap", () => {
    const rows = [row("2026-12-01", "/a", "Direct", "1")];
    expect(foldTail(rows, "pagePath", "screenPageViews", DAILY_CAP)).toEqual([
      { ...rows[0], folded: false },
    ]);
  });
});

describe("periodDate", () => {
  it("dates a day, an ISO week on its Monday and a month on its 1st", () => {
    expect(periodDate("20261207", "date")).toBe("2026-12-07");
    expect(periodDate("202612", "yearMonth")).toBe("2026-12-01");
    expect(periodDate("202649", "isoYearIsoWeek")).toBe("2026-11-30");
    // ISO week 1 of 2026 starts on Monday 2025-12-29; 2020 had a week 53.
    expect(periodDate("202601", "isoYearIsoWeek")).toBe("2025-12-29");
    expect(periodDate("202053", "isoYearIsoWeek")).toBe("2020-12-28");
    expect(() => periodDate("202613", "yearMonth")).toThrow(/yearMonth/);
    expect(() => periodDate("2026-12", "yearMonth")).toThrow();
  });
});

describe("the users streams", () => {
  const stream = connector.streams.find((s) => s.name === "users_daily");
  if (!stream) throw new Error("no users stream");
  const exchange = (
    dims: string[],
    metrics: string[],
    rows: [string[], string[]][],
    returning: boolean,
  ): Exchange => ({
    request: {
      method: "POST",
      url: URL_,
      body: {
        dimensions: [{ name: "date" }, ...dims.map((name) => ({ name }))],
        metrics: metrics.map((name) => ({ name })),
        ...(returning
          ? {
              dimensionFilter: {
                filter: { fieldName: "newVsReturning", stringFilter: { value: "returning" } },
              },
            }
          : {}),
      },
    },
    response: {
      body: {
        dimensionHeaders: [{ name: "date" }, ...dims.map((name) => ({ name }))],
        metricHeaders: metrics.map((name) => ({ name, type: "TYPE_INTEGER" })),
        rows: rows.map(([d, m]) => ({
          dimensionValues: d.map((value) => ({ value })),
          metricValues: m.map((value) => ({ value })),
        })),
        rowCount: rows.length,
        metadata: { timeZone: "UTC" },
      },
    },
  });

  it("caps returning users at users, and never adds up two rows for one key", async () => {
    const channel = ["sessionDefaultChannelGroup"];
    const { ctx: c } = ctx([
      // Returning reports first: a recording without a filter would match a filtered request too.
      exchange(channel, ["activeUsers"], [[["20261201", "Direct"], ["12"]]], true),
      exchange([], ["activeUsers"], [[["20261201"], ["12"]]], true),
      exchange(
        channel,
        ["activeUsers", "totalUsers"],
        [
          [
            ["20261201", "Direct"],
            ["10", "11"],
          ],
          [
            ["20261201", ""],
            ["4", "4"],
          ],
          [
            ["20261201", "(not set)"],
            ["3", "3"],
          ],
        ],
        false,
      ),
      exchange([], ["activeUsers", "totalUsers"], [[["20261201"], ["15", "16"]]], false),
    ]);
    const { rows } = await stream.read(c, {
      window: { from: "2026-12-01", to: "2026-12-01" },
      mode: "incremental",
      state: null,
    });
    const r = (channelGroup: string, active: number, total: number, returning: number) => ({
      date: "2026-12-01",
      channelGroup,
      activeUsers: active,
      totalUsers: total,
      returningUsers: returning,
    });
    expect(rows).toEqual([
      r("Direct", 10, 11, 10),
      r("(not set)", 4, 4, 0),
      r("(all)", 15, 16, 12),
    ]);
  });
});
