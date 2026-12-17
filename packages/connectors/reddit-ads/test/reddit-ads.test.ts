import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  centAmount,
  connector,
  localMidnightUtc,
  microAmount,
  type Names,
  redditError,
  refreshAccessToken,
  reportBody,
  spans,
  statsRecords,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  USER_AGENT,
  wholeCount,
} from "../src/index.ts";

const creds = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const signal = new AbortController().signal;

const names: Names = {
  campaigns: new Map([["c1", { name: "Campaign One", objective: "CONVERSIONS" }]]),
  adGroups: new Map([["g1", { name: "Group One", campaignId: "c1" }]]),
  ads: new Map([
    ["a1", { name: "Ad One", adGroupId: "g1" }],
    ["a2", { name: "", adGroupId: "g1" }],
    ["a3", { name: "Lost", adGroupId: "g9" }],
  ]),
};

/** Answers each request from a function of its URL, keeping what was sent. */
function server(answer: (url: string, body: unknown) => unknown) {
  const sent: { url: string; method: string; headers: Headers; body: unknown }[] = [];
  const http = async (req: Request) => {
    const text = req.method === "POST" ? await req.text() : "";
    const body = text ? JSON.parse(text) : undefined;
    sent.push({ url: req.url, method: req.method, headers: req.headers, body });
    return Response.json(answer(req.url, body));
  };
  return { http, sent };
}

describe("amounts and counts", () => {
  it("moves micro-currency's point exactly, rounding a fraction of a micro", () => {
    expect(microAmount(12_345_678, "spend")).toBe("12.345678");
    expect(microAmount("1000000", "spend")).toBe("1");
    expect(microAmount(2.6, "spend")).toBe("0.000003");
    expect(microAmount(undefined, "spend")).toBe("0");
    expect(() => microAmount(1e21, "spend")).toThrow(/out of range/);
  });

  it("reads conversion values as cents", () => {
    expect(centAmount(12_345, "v")).toBe("123.45");
    expect(centAmount(5, "v")).toBe("0.05");
    expect(centAmount(1_000, "v")).toBe("10");
    expect(centAmount(0, "v")).toBe("0");
    expect(centAmount(null, "v")).toBe("0");
    expect(() => centAmount("ten", "v")).toThrow(/not an amount/);
  });

  it("takes whole counts only, and 0 for a missing one", () => {
    expect(wholeCount(7, "clicks")).toBe(7);
    expect(wholeCount("12", "clicks")).toBe(12);
    expect(wholeCount(undefined, "clicks")).toBe(0);
    expect(() => wholeCount(1.5, "clicks")).toThrow(/not a count/);
    expect(() => wholeCount(-1, "clicks")).toThrow(/not a count/);
  });
});

describe("spans and their bounds", () => {
  it("cuts a window into spans of at most 31 days", () => {
    expect(spans({ from: "2026-01-01", to: "2026-03-05" })).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("sends each bound as the account's local midnight, in UTC on the hour", () => {
    expect(localMidnightUtc("2026-11-01", "America/Denver")).toBe("2026-11-01T06:00:00Z");
    expect(localMidnightUtc("2026-11-02", "America/Denver")).toBe("2026-11-02T07:00:00Z");
    expect(localMidnightUtc("2026-03-29", "Europe/London")).toBe("2026-03-29T00:00:00Z");
    expect(localMidnightUtc("2026-03-30", "Europe/London")).toBe("2026-03-29T23:00:00Z");
    expect(localMidnightUtc("2026-06-01", "UTC")).toBe("2026-06-01T00:00:00Z");
    // India's half-hour offset rounds down to the hour before.
    expect(localMidnightUtc("2026-06-01", "Asia/Kolkata")).toBe("2026-05-31T18:00:00Z");
  });

  it("asks for days by date and the level's id, the end exclusive, in the account's zone", () => {
    expect(
      reportBody(
        "ad_group",
        ["impressions", "spend"],
        { from: "2026-11-01", to: "2026-11-03" },
        "America/Denver",
      ),
    ).toEqual({
      data: {
        starts_at: "2026-11-01T06:00:00Z",
        ends_at: "2026-11-04T07:00:00Z",
        breakdowns: ["date", "ad_group_id"],
        fields: ["IMPRESSIONS", "SPEND"],
        time_zone_id: "America/Denver",
      },
    });
  });

  it("reads each entity's days by their date, and refuses a row without its id", () => {
    const body = {
      data: {
        metrics: [
          { date: "2026-11-01", campaign_id: "c1", impressions: 10 },
          { date: "2026-11-02T00:00:00Z", campaign_id: 42, impressions: 5 },
        ],
      },
    };
    expect(statsRecords(body, "campaign")).toEqual([
      {
        id: "c1",
        date: "2026-11-01",
        stats: { date: "2026-11-01", campaign_id: "c1", impressions: 10 },
      },
      {
        id: "42",
        date: "2026-11-02",
        stats: { date: "2026-11-02T00:00:00Z", campaign_id: 42, impressions: 5 },
      },
    ]);
    expect(() => statsRecords({ data: { metrics: [{ date: "2026-11-01" }] } }, "ad")).toThrow(
      /no ad_id/,
    );
    expect(statsRecords({ data: { metrics: [] } }, "campaign")).toEqual([]);
  });
});

describe("rows", () => {
  const day = (id: string, stats: Record<string, unknown>) => ({ id, date: "2026-11-01", stats });

  it("names a campaign from the list, or by its id once Reddit no longer lists it", () => {
    const stats = { impressions: 100, clicks: 4, spend: 2_500_000 };
    expect(toCampaignReportRow(day("c1", stats), names, "USD")).toEqual({
      date: "2026-11-01",
      campaignId: "c1",
      campaignName: "Campaign One",
      objective: "CONVERSIONS",
      impressions: 100,
      clicks: 4,
      spend: "2.5",
      currency: "USD",
    });
    expect(toCampaignReportRow(day("c9", stats), names, "USD").campaignName).toBe(
      "Reddit campaign c9",
    );
  });

  it("adds click-through and view-through conversions, valued in cents, dropping empty ones", () => {
    const rows = toCampaignActionsRows(
      day("c1", {
        conversion_purchase_clicks: 2,
        conversion_purchase_views: 1,
        conversion_purchase_total_value: 15_000,
        conversion_add_to_cart_clicks: 0,
        conversion_add_to_cart_views: 0,
        conversion_add_to_cart_total_value: 0,
        conversion_sign_up_views: 3,
      }),
      "USD",
    );
    expect(rows).toEqual([
      {
        date: "2026-11-01",
        campaignId: "c1",
        actionType: "purchase",
        conversions: "3",
        conversionsValue: "150",
        currency: "USD",
      },
      {
        date: "2026-11-01",
        campaignId: "c1",
        actionType: "sign_up",
        conversions: "3",
        conversionsValue: "0",
        currency: "USD",
      },
    ]);
  });

  it("files ad groups and ads under their campaign, and leaves out ones the lists can't place", () => {
    const stats = { impressions: 1, clicks: 0, spend: 0 };
    expect(toAdGroupReportRow(day("g1", stats), names, "USD")?.campaignId).toBe("c1");
    expect(toAdGroupReportRow(day("g9", stats), names, "USD")).toBeNull();
    expect(toAdReportRow(day("a1", stats), names, "USD")).toMatchObject({
      campaignId: "c1",
      adGroupId: "g1",
      adName: "Ad One",
    });
    expect(toAdReportRow(day("a2", stats), names, "USD")?.adName).toBe("Reddit ad a2");
    expect(toAdReportRow(day("a3", stats), names, "USD")).toBeNull();
    const purchase = { conversion_purchase_clicks: 1, conversion_purchase_total_value: 999 };
    expect(toAdActionsRows(day("a1", purchase), names, "USD")).toEqual([
      {
        date: "2026-11-01",
        campaignId: "c1",
        adGroupId: "g1",
        adId: "a1",
        actionType: "purchase",
        conversions: "1",
        conversionsValue: "9.99",
        currency: "USD",
      },
    ]);
    expect(toAdActionsRows(day("a3", purchase), names, "USD")).toEqual([]);
  });
});

describe("errors", () => {
  it("sorts Reddit's statuses into the SDK's errors", () => {
    const limited = redditError(429, "", "30");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect(redditError(401, "", null)).toBeInstanceOf(ReauthRequiredError);
    expect(redditError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(redditError(404, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(redditError(503, "", null)).toBeInstanceOf(TransientError);
    const bad = redditError(
      400,
      JSON.stringify({ error: { code: 400, message: "bad field" } }),
      null,
    );
    expect(bad).toBeInstanceOf(PermanentError);
    expect(bad.message).toBe("Reddit 400: 400, bad field");
  });
});

describe("reading reports", () => {
  it("posts the same body to each next page on Reddit's host, and stops off it", async () => {
    const base = "https://ads-api.reddit.com/api/v3";
    const { http, sent } = server((url) => {
      if (url === `${base}/ad_accounts/a2_x`) {
        return { data: { id: "a2_x", currency: "USD", time_zone_id: "UTC" } };
      }
      if (url.endsWith("/reports")) {
        return {
          data: { metrics: [{ date: "2026-11-01", campaign_id: "c1", impressions: 1 }] },
          pagination: { next_url: `${base}/ad_accounts/a2_x/reports?page.token=p2` },
        };
      }
      if (url.endsWith("page.token=p2")) {
        return {
          data: { metrics: [{ date: "2026-11-02", campaign_id: "c1", impressions: 2 }] },
          pagination: { next_url: "https://elsewhere.example/reports?page.token=p3" },
        };
      }
      return { data: [] };
    });
    const stream = connector.streams.find((s) => s.name === "campaign_report_daily");
    const logs: unknown[] = [];
    const got = await stream?.read(
      {
        credentials: creds,
        signal,
        http,
        config: { adAccountId: "a2_x" },
        accountTimeZone: "UTC",
        log: (m: string) => logs.push(m),
      } as never,
      { window: { from: "2026-11-01", to: "2026-11-02" }, cursor: null } as never,
    );
    expect(got?.rows.map((r) => (r as unknown as { impressions: number }).impressions)).toEqual([
      1, 2,
    ]);
    const reports = sent.filter((s) => s.method === "POST");
    expect(reports.map((s) => s.url)).toEqual([
      `${base}/ad_accounts/a2_x/reports`,
      `${base}/ad_accounts/a2_x/reports?page.token=p2`,
    ]);
    expect(reports[1]?.body).toEqual(reports[0]?.body);
    expect(sent.every((s) => s.headers.get("user-agent") === USER_AGENT)).toBe(true);
    expect(sent.every((s) => s.headers.get("authorization") === "Bearer demo-access-token")).toBe(
      true,
    );
  });
});

describe("accounts and the login", () => {
  const base = "https://ads-api.reddit.com/api/v3";

  it("lists the ad accounts of every business, across pages", async () => {
    const { http } = server((url) => {
      if (url === `${base}/me/businesses?page_size=1000`) {
        return {
          data: [{ id: "b1" }],
          pagination: { next_url: `${base}/me/businesses?page.token=2` },
        };
      }
      if (url === `${base}/me/businesses?page.token=2`) return { data: [{ id: "b2" }] };
      if (url === `${base}/businesses/b1/ad_accounts?page_size=1000`) {
        return {
          data: [{ id: "a2_one", name: "One", currency: "USD", time_zone_id: "America/Denver" }],
        };
      }
      if (url === `${base}/businesses/b2/ad_accounts?page_size=1000`) {
        return { data: [{ id: "a2_two", currency: "eur", time_zone_id: "Mars/Base" }] };
      }
      throw new Error(url);
    });
    expect(await connector.listAccounts?.({ credentials: creds, signal, http } as never)).toEqual([
      { id: "a2_one", name: "One", timeZone: "America/Denver", currency: "USD" },
      { id: "a2_two", name: "Reddit ad account a2_two", timeZone: "UTC", currency: null },
    ]);
  });

  it("keys the login by the user's id", async () => {
    const { http } = server(() => ({ data: { id: "t2_demo", username: "demo" } }));
    await expect(
      connector.identityKey?.({ credentials: creds, signal, http } as never),
    ).resolves.toBe("t2_demo");
  });

  it("takes an ad account id trimmed, and refuses one with other characters", () => {
    expect(connector.configSchema.parse({ adAccountId: " a2_abc123 " })).toEqual({
      adAccountId: "a2_abc123",
    });
    expect(connector.configSchema.safeParse({ adAccountId: "a2/../x" }).success).toBe(false);
  });

  it("never follows a next page off Reddit's Ads API host", async () => {
    const { http, sent } = server(() => ({
      data: [],
      pagination: { next_url: "https://elsewhere.example/api/v3/me/businesses?page.token=x" },
    }));
    await connector.listAccounts?.({ credentials: creds, signal, http } as never);
    expect(sent).toHaveLength(1);
  });
});

describe("refresh", () => {
  const sent: Request[] = [];
  const reply =
    (status: number, body: unknown) =>
    async (req: Request): Promise<Response> => {
      sent.push(req);
      return new Response(JSON.stringify(body), { status });
    };

  it("trades the refresh token with the app's ID and secret as Basic credentials", async () => {
    sent.length = 0;
    const got = await refreshAccessToken(
      {
        credentials: creds,
        signal,
        http: reply(200, {
          access_token: "new-access",
          refresh_token: "new-refresh",
          expires_in: 3600,
          token_type: "bearer",
          scope: "adsread",
        }),
      },
      () => Date.parse("2026-12-07T12:00:00Z"),
    );
    expect(got).toEqual({
      credentials: { ...creds, accessToken: "new-access", refreshToken: "new-refresh" },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://www.reddit.com/api/v1/access_token");
    expect(sent[0]?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("demo-client-id:demo-client-secret").toString("base64")}`,
    );
    expect(Object.fromEntries(new URLSearchParams(await sent[0]?.text()))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "demo-refresh-token",
    });
  });

  it("keeps the refresh token when none comes back, and asks for a sign-in when refused", async () => {
    const kept = await refreshAccessToken({
      credentials: creds,
      signal,
      http: reply(200, { access_token: "a", expires_in: 3600 }),
    });
    expect(kept.credentials.refreshToken).toBe("demo-refresh-token");
    const call = (status: number, body: unknown = {}) =>
      refreshAccessToken({ credentials: creds, signal, http: reply(status, body) });
    await expect(call(200, { error: "invalid_grant" })).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(call(400)).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(call(401)).rejects.toBeInstanceOf(PermanentError);
    await expect(call(500)).rejects.toBeInstanceOf(TransientError);
    await expect(call(429)).rejects.toBeInstanceOf(RateLimitedError);
  });
});
