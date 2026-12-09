import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  capQueries,
  classifyGoogleError,
  connector,
  numberToDecimal,
  OTHER,
  weightedPosition,
} from "../src/index.ts";
import type { QueryRow } from "../src/queries.ts";
import { replay, type Exchange } from "./replay.ts";

const q = (
  query: string,
  clicks: number,
  impressions: number,
  position = "5",
  date = "2026-11-01",
): QueryRow => ({
  date,
  query,
  clicks,
  impressions,
  position,
});

/** Position times impressions, summed exactly, in units of 10^-12. */
const weighted = (rows: readonly { position: string; impressions: number }[]) =>
  rows.reduce((sum, r) => {
    const [int = "0", frac = ""] = r.position.split(".");
    return sum + BigInt(int + frac.padEnd(12, "0")) * BigInt(r.impressions);
  }, 0n);

/** True when two weighted sums agree to the warehouse's six decimal places. */
const sameAtSix = (a: bigint, b: bigint) => (a > b ? a - b : b - a) < 500_000n;

const totals = (rows: readonly QueryRow[]) => ({
  clicks: rows.reduce((s, r) => s + r.clicks, 0),
  impressions: rows.reduce((s, r) => s + r.impressions, 0),
});

describe("capQueries", () => {
  it("leaves a day under the limit untouched", () => {
    const day = [q("a", 3, 30), q("b", 1, 10)];
    expect(capQueries(day, 5)).toEqual(day.map((r) => ({ ...r, kind: "query" })));
  });

  it("keeps clicks and impressions exact when it folds the tail", () => {
    const day = Array.from({ length: 50 }, (_, i) =>
      q(`query ${i}`, i % 7, 10 + i * 3, `${1 + (i % 9)}.25`),
    );
    const capped = capQueries(day, 5);
    expect(totals(capped)).toEqual(totals(day));
    // Position times impressions too, to the warehouse's six decimal places.
    expect(sameAtSix(weighted(capped), weighted(day))).toBe(true);
  });

  it("names the tail (other) and marks it so", () => {
    const capped = capQueries([q("a", 5, 50), q("b", 4, 40), q("c", 0, 1)], 1);
    expect(capped.at(-1)).toMatchObject({
      kind: "other",
      query: OTHER,
      clicks: 4,
      impressions: 41,
    });
  });

  it("keeps a query with impressions and no clicks", () => {
    const capped = capQueries([q("clicked", 9, 10), q("seen", 0, 900), q("tail", 1, 5)], 1);
    expect(capped.filter((r) => r.kind === "query").map((r) => r.query)).toEqual([
      "clicked",
      "seen",
    ]);
  });

  it("keeps a high-click query that would never rank on impressions", () => {
    const day = [
      q("brand", 40, 60),
      ...Array.from({ length: 5 }, (_, i) => q(`broad ${i}`, 0, 1000 + i)),
    ];
    const kept = capQueries(day, 2)
      .filter((r) => r.kind === "query")
      .map((r) => r.query);
    expect(kept).toContain("brand");
  });

  it("keeps the union of both rankings, at most twice the limit plus the tail", () => {
    const day = [
      ...Array.from({ length: 10 }, (_, i) => q(`clicks ${i}`, 100 + i, 1)),
      ...Array.from({ length: 10 }, (_, i) => q(`views ${i}`, 0, 1000 + i)),
    ];
    const capped = capQueries(day, 3);
    expect(capped.filter((r) => r.kind === "query")).toHaveLength(6);
    expect(capped).toHaveLength(7);
  });

  it("ranks nothing by a measure that is zero all day", () => {
    const day = Array.from({ length: 6 }, (_, i) => q(`q${i}`, 0, 10 + i));
    expect(
      capQueries(day, 2)
        .filter((r) => r.kind === "query")
        .map((r) => r.query),
    ).toEqual(["q4", "q5"]);
  });

  it("adds no (other) row when the rankings cover every query", () => {
    const capped = capQueries([q("a", 5, 1), q("b", 0, 50), q("c", 4, 2)], 2);
    // Top 2 by clicks: a, c. Top 2 by impressions: b, c.
    expect(capped.map((r) => r.kind)).toEqual(["query", "query", "query"]);
  });

  it("folds an empty or overlong query into (other) instead of failing the day", () => {
    const long = "x".repeat(1001);
    const capped = capQueries([q("a", 5, 50), q("", 2, 20), q(long, 1, 10)], 10);
    expect(capped.map((r) => [r.kind, r.query])).toEqual([
      ["query", "a"],
      ["other", OTHER],
    ]);
    expect(capped[1]).toMatchObject({ clicks: 3, impressions: 30 });
  });

  it("caps a day of 50,000 queries quickly", () => {
    const day = Array.from({ length: 50_000 }, (_, i) => q(`query ${i}`, i % 5, 1 + (i % 97)));
    const started = performance.now();
    expect(capQueries(day, 500).length).toBeLessThanOrEqual(1001);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("caps each day on its own", () => {
    const rows = [
      ...["a", "b", "c"].map((n, i) => q(n, i, 10 + i, "3", "2026-11-01")),
      ...["d", "e"].map((n, i) => q(n, i, 10 + i, "3", "2026-11-02")),
    ];
    const capped = capQueries(rows, 1);
    expect(capped.filter((r) => r.date === "2026-11-01" && r.kind === "other")).toHaveLength(1);
    expect(capped.filter((r) => r.date === "2026-11-02" && r.kind === "other")).toHaveLength(1);
  });
});

describe("weightedPosition", () => {
  it("is the impression-weighted mean", () => {
    expect(
      weightedPosition([
        { position: "2", impressions: 10 },
        { position: "4", impressions: 30 },
      ]),
    ).toBe("3.5");
  });

  it("rounds only past what the warehouse keeps once multiplied back", () => {
    const rows = [
      { position: "23.2", impressions: 75 },
      { position: "18.25", impressions: 210 },
      { position: "41", impressions: 33 },
    ];
    const avg = weightedPosition(rows);
    expect(avg).toBe("21.7783018868");
    // 21.7783018868 x 318 = 6925.5000000024, which is 6925.5 at six places.
    expect(sameAtSix(weighted([{ position: avg, impressions: 318 }]), weighted(rows))).toBe(true);
  });

  it("is zero for no impressions", () => {
    expect(weightedPosition([])).toBe("0");
  });
});

describe("numberToDecimal", () => {
  it.each([
    [7.2, "7.2"],
    [41, "41"],
    [1.0416666666666667, "1.0416666666666667"],
    [1e-7, "0.0000001"],
    [1e21, "1000000000000000000000"],
  ])("reads %s as %s", (input, out) => {
    expect(numberToDecimal(input)).toBe(out);
  });

  it("refuses NaN", () => {
    expect(() => numberToDecimal(Number.NaN)).toThrow(PermanentError);
  });
});

describe("the query stream", () => {
  const URL_ =
    "https://searchconsole.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.example.com%2F/searchAnalytics/query";
  const stream = connector.streams.find((s) => s.name === "search_by_query_daily");
  if (!stream) throw new Error("no query stream");
  const ctx = (exchanges: Exchange[]) => {
    const r = replay(exchanges);
    return {
      requests: r.requests,
      ctx: testContext({
        config: { siteUrl: "https://www.example.com/" },
        credentials: { clientId: "c", clientSecret: "s", refreshToken: "r", accessToken: "a" },
        http: r.http,
      }),
    };
  };

  it("asks for one day at a time, web search only, and pages within a day", async () => {
    const full = Array.from({ length: 25_000 }, (_, i) => ({
      keys: ["2026-11-01", `query ${i}`],
      clicks: 0,
      impressions: 1,
      ctr: 0,
      position: 10,
    }));
    const { ctx: c, requests } = ctx([
      {
        request: { method: "POST", url: URL_, body: { startDate: "2026-11-01", startRow: 0 } },
        response: { body: { rows: full } },
      },
      {
        request: { method: "POST", url: URL_, body: { startDate: "2026-11-01", startRow: 25_000 } },
        response: {
          body: {
            rows: [{ keys: ["2026-11-01", "last"], clicks: 1, impressions: 2, position: 3 }],
          },
        },
      },
      {
        request: { method: "POST", url: URL_, body: { startDate: "2026-11-02" } },
        response: { body: {} },
      },
    ]);
    const { rows } = await stream.read(c, {
      window: { from: "2026-11-01", to: "2026-11-02" },
      mode: "incremental",
      state: null,
    });
    expect(requests.map((r) => r.body)).toEqual([
      expect.objectContaining({
        startDate: "2026-11-01",
        endDate: "2026-11-01",
        type: "web",
        startRow: 0,
      }),
      expect.objectContaining({ startDate: "2026-11-01", endDate: "2026-11-01", startRow: 25_000 }),
      expect.objectContaining({ startDate: "2026-11-02", endDate: "2026-11-02", startRow: 0 }),
    ]);
    // "last" by clicks; it and the first 499 by impressions; and the folded tail.
    expect(rows).toHaveLength(501);
    expect(rows.reduce((s, r) => s + (r as unknown as QueryRow).impressions, 0)).toBe(25_002);
  });
});

describe("classifyGoogleError", () => {
  it("separates a dead login from a site it can't reach", () => {
    expect(classifyGoogleError(401, "", "x")).toBeInstanceOf(ReauthRequiredError);
    const denied = JSON.stringify({
      error: {
        code: 403,
        message: "User does not have sufficient permission for site 'sc-domain:example.com'.",
        status: "PERMISSION_DENIED",
      },
    });
    expect(classifyGoogleError(403, denied, "x")).toBeInstanceOf(AccessDeniedError);
  });

  it("retries a rate limit Google sends as a 403", () => {
    const legacy = JSON.stringify({
      error: {
        code: 403,
        message: "User Rate Limit Exceeded",
        errors: [
          {
            domain: "usageLimits",
            reason: "userRateLimitExceeded",
            message: "User Rate Limit Exceeded",
          },
        ],
      },
    });
    expect(classifyGoogleError(403, legacy, "x")).toBeInstanceOf(RateLimitedError);
    const exhausted = JSON.stringify({
      error: { code: 403, message: "Quota exceeded.", status: "RESOURCE_EXHAUSTED" },
    });
    expect(classifyGoogleError(403, exhausted, "x")).toBeInstanceOf(RateLimitedError);
  });

  it("retries Search Console's per-minute quota and server errors", () => {
    const quota = JSON.stringify({
      error: {
        code: 429,
        message: "Search Analytics load quota exceeded.",
        status: "RESOURCE_EXHAUSTED",
      },
    });
    expect(classifyGoogleError(429, quota, "x", "12")).toMatchObject({ retryAfterSeconds: 12 });
    expect(classifyGoogleError(429, quota, "x")).toBeInstanceOf(RateLimitedError);
    expect(classifyGoogleError(500, "", "x")).toBeInstanceOf(TransientError);
  });
});
