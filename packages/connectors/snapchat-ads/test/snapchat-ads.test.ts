import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  localMidnight,
  microAmount,
  type Names,
  refreshAccessToken,
  snapchatError,
  spans,
  statsParams,
  statsRecords,
  toAdActionsRows,
  toAdReportRow,
  toAdSquadReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  TooLargeError,
  wholeCount,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const ACCOUNT = "00000000-0000-4000-8000-00000000ad01";
const creds = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const signal = new AbortController().signal;

const names: Names = {
  campaigns: new Map([["c1", { name: "Campaign One", objective: "WEB_CONVERSION" }]]),
  adSquads: new Map([["s1", { name: "Squad One", campaignId: "c1" }]]),
  ads: new Map([
    ["a1", { name: "Ad One", adSquadId: "s1" }],
    ["a2", { name: "", adSquadId: "s1" }],
    ["a3", { name: "Lost", adSquadId: "s9" }],
  ]),
};

describe("amounts and counts", () => {
  it("moves micro-currency's point exactly, rounding a fraction of a micro", () => {
    expect(microAmount(12_345_678, "spend")).toBe("12.345678");
    expect(microAmount("1000000", "spend")).toBe("1");
    expect(microAmount(1.6, "spend")).toBe("0.000002");
    expect(microAmount(undefined, "spend")).toBe("0");
    expect(() => microAmount("12x", "spend")).toThrow(/not an amount/);
    expect(() => microAmount(1e21, "spend")).toThrow(/out of range/);
  });

  it("takes whole counts only, and 0 for a missing one", () => {
    expect(wholeCount(42, "impressions")).toBe(42);
    expect(wholeCount("7", "impressions")).toBe(7);
    expect(wholeCount(undefined, "impressions")).toBe(0);
    expect(() => wholeCount(1.5, "impressions")).toThrow(/not a count/);
    expect(() => wholeCount(-1, "impressions")).toThrow(/not a count/);
  });
});

describe("spans and their bounds", () => {
  it("cuts a window into spans of at most 31 days", () => {
    const got = spans({ from: "2026-01-01", to: "2026-03-05" });
    expect(got).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("writes each bound as the account's own midnight, with the offset in force then", () => {
    expect(localMidnight("2026-11-01", "America/Denver")).toBe("2026-11-01T00:00:00-06:00");
    expect(localMidnight("2026-11-02", "America/Denver")).toBe("2026-11-02T00:00:00-07:00");
    expect(localMidnight("2026-03-29", "Europe/London")).toBe("2026-03-29T00:00:00+00:00");
    expect(localMidnight("2026-03-30", "Europe/London")).toBe("2026-03-30T00:00:00+01:00");
    expect(localMidnight("2026-06-01", "UTC")).toBe("2026-06-01T00:00:00+00:00");
  });

  it("asks for days, the end exclusive, with Ads Manager's attribution spelled out", () => {
    const params = statsParams(
      "campaign",
      ["impressions", "spend"],
      { from: "2026-10-30", to: "2026-11-02" },
      "America/Denver",
    );
    expect(params).toEqual({
      granularity: "DAY",
      breakdown: "campaign",
      fields: "impressions,spend",
      start_time: "2026-10-30T00:00:00-06:00",
      end_time: "2026-11-03T00:00:00-07:00",
      swipe_up_attribution_window: "28_DAY",
      view_attribution_window: "1_DAY",
      action_report_time: "impression",
      omit_empty: "true",
    });
  });

  it("reads each entity's days by their local date", () => {
    const body = {
      request_status: "SUCCESS",
      timeseries_stats: [
        {
          sub_request_status: "SUCCESS",
          timeseries_stat: {
            breakdown_stats: {
              campaign: [
                {
                  id: "c1",
                  timeseries: [
                    { start_time: "2026-11-01T00:00:00.000-06:00", stats: { impressions: 5 } },
                    { start_time: "2026-11-02T00:00:00.000-07:00", stats: {} },
                  ],
                },
              ],
            },
          },
        },
      ],
    };
    expect(statsRecords(body, "campaign")).toEqual([
      { id: "c1", date: "2026-11-01", stats: { impressions: 5 } },
      { id: "c1", date: "2026-11-02", stats: {} },
    ]);
    expect(statsRecords(body, "ad")).toEqual([]);
  });
});

describe("rows", () => {
  const stats = {
    impressions: 1000,
    swipes: 20,
    spend: 5_500_000,
    video_views: 300,
    conversion_purchases: 2,
    conversion_purchases_value: 83_980_000,
    conversion_add_cart: 0,
    conversion_add_cart_value: 0,
    conversion_sign_ups: 1,
  };

  it("names a campaign from the list, or by its id once Snap no longer lists it", () => {
    expect(toCampaignReportRow({ id: "c1", date: "2026-11-01", stats }, names, "USD")).toEqual({
      date: "2026-11-01",
      campaignId: "c1",
      campaignName: "Campaign One",
      objective: "WEB_CONVERSION",
      impressions: 1000,
      clicks: 20,
      spend: "5.5",
      videoViews: 300,
      currency: "USD",
    });
    const lost = toCampaignReportRow({ id: "c9", date: "2026-11-01", stats: {} }, names, "USD");
    expect(lost.campaignName).toBe("Snapchat campaign c9");
    expect(lost).not.toHaveProperty("objective");
    expect(lost.spend).toBe("0");
  });

  it("gives one row per conversion a day has, dropping ones with neither count nor value", () => {
    expect(toCampaignActionsRows({ id: "c1", date: "2026-11-01", stats }, "USD")).toEqual([
      {
        date: "2026-11-01",
        campaignId: "c1",
        actionType: "purchase",
        conversions: "2",
        conversionsValue: "83.98",
        currency: "USD",
      },
      {
        date: "2026-11-01",
        campaignId: "c1",
        actionType: "sign_up",
        conversions: "1",
        conversionsValue: "0",
        currency: "USD",
      },
    ]);
  });

  it("files ad squads and ads under their campaign, and leaves out ones the lists can't place", () => {
    const squad = toAdSquadReportRow({ id: "s1", date: "2026-11-01", stats }, names, "USD");
    expect(squad).toMatchObject({ campaignId: "c1", adSquadId: "s1", adSquadName: "Squad One" });
    expect(toAdSquadReportRow({ id: "s9", date: "2026-11-01", stats }, names, "USD")).toBeNull();

    const ad = toAdReportRow({ id: "a1", date: "2026-11-01", stats }, names, "USD");
    expect(ad).toMatchObject({ campaignId: "c1", adSquadId: "s1", adId: "a1", adName: "Ad One" });
    const unnamed = toAdReportRow({ id: "a2", date: "2026-11-01", stats }, names, "USD");
    expect(unnamed?.adName).toBe("Snapchat ad a2");
    expect(toAdReportRow({ id: "a3", date: "2026-11-01", stats }, names, "USD")).toBeNull();
    expect(toAdReportRow({ id: "a9", date: "2026-11-01", stats }, names, "USD")).toBeNull();

    const actions = toAdActionsRows({ id: "a1", date: "2026-11-01", stats }, names, "USD");
    expect(actions.map((a) => [a.adSquadId, a.actionType])).toEqual([
      ["s1", "purchase"],
      ["s1", "sign_up"],
    ]);
    expect(toAdActionsRows({ id: "a3", date: "2026-11-01", stats }, names, "USD")).toEqual([]);
  });
});

describe("errors", () => {
  it("sorts Snap's statuses into the SDK's errors", () => {
    expect(snapchatError(401, "", null)).toBeInstanceOf(ReauthRequiredError);
    expect(snapchatError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(snapchatError(404, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(snapchatError(503, "", null)).toBeInstanceOf(TransientError);
    const limited = snapchatError(429, "", "12");
    expect(limited).toBeInstanceOf(RateLimitedError);
    const body = JSON.stringify({
      request_status: "ERROR",
      error_code: "E9001",
      display_message: "Response too large",
    });
    const large = snapchatError(400, body, null);
    expect(large).toBeInstanceOf(TooLargeError);
    expect(large.message).toBe("Snapchat 400: E9001, Response too large");
    const bad = snapchatError(400, '{"error_code":"E1008","debug_message":"bad field"}', null);
    expect(bad).toBeInstanceOf(PermanentError);
    expect(bad).not.toBeInstanceOf(TooLargeError);
  });

  it("halves a span Snap says is too large, down to single days", async () => {
    const asked: string[] = [];
    const http = async (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith(`/adaccounts/${ACCOUNT}`)) {
        return Response.json({
          adaccounts: [{ adaccount: { id: ACCOUNT, currency: "USD", timezone: "UTC" } }],
        });
      }
      const from = url.searchParams.get("start_time")?.slice(0, 10) ?? "";
      const to = url.searchParams.get("end_time")?.slice(0, 10) ?? "";
      asked.push(`${from}..${to}`);
      if (from === "2026-11-01" && to !== "2026-11-02") {
        return Response.json({ request_status: "ERROR", error_code: "E9001" }, { status: 400 });
      }
      return Response.json({
        timeseries_stats: [
          {
            timeseries_stat: {
              breakdown_stats: {
                campaign: [
                  {
                    id: "c1",
                    timeseries: [{ start_time: `${from}T00:00:00.000+00:00`, stats: {} }],
                  },
                ],
              },
            },
          },
        ],
      });
    };
    const stream = connector.streams.find((s) => s.name === "campaign_actions_daily");
    const ctx = testContext({
      config: { adAccountId: ACCOUNT },
      credentials: creds,
      http,
      accountTimeZone: "UTC",
    });
    await stream?.read(ctx as never, { window: { from: "2026-11-01", to: "2026-11-04" } } as never);
    expect(asked).toEqual([
      "2026-11-01..2026-11-05",
      "2026-11-01..2026-11-03",
      "2026-11-01..2026-11-02",
      "2026-11-02..2026-11-03",
      "2026-11-03..2026-11-05",
    ]);
  });
});

describe("accounts and the login", () => {
  const ctx = { credentials: creds, signal, http: recordedHttp(recordings as Recording[]) };

  it("lists the ad accounts of every organization, across pages", async () => {
    const accounts = await connector.listAccounts?.(ctx as never);
    expect(accounts).toEqual([
      {
        id: ACCOUNT,
        name: "Demo Ad Account",
        timeZone: "America/Denver",
        currency: "USD",
      },
      {
        id: "00000000-0000-4000-8000-00000000ad02",
        name: "Demo Ad Account 2",
        timeZone: "Europe/London",
        currency: "GBP",
      },
    ]);
  });

  it("keys the login by the member's id", async () => {
    await expect(connector.identityKey?.(ctx as never)).resolves.toBe(
      "00000000-0000-4000-8000-0000000000e1",
    );
  });

  it("takes an ad account id in any case, and refuses one that isn't a UUID", () => {
    expect(
      connector.configSchema.parse({ adAccountId: "8ADC3DB7-8148-4FBF-999C-8D2266369D74" }),
    ).toEqual({ adAccountId: "8adc3db7-8148-4fbf-999c-8d2266369d74" });
    expect(connector.configSchema.safeParse({ adAccountId: "549700000001" }).success).toBe(false);
  });

  it("never follows a next link off Snap's API host", async () => {
    const seen: string[] = [];
    const http = async (req: Request) => {
      seen.push(req.url);
      return Response.json({
        organizations: [],
        paging: { next_link: "https://elsewhere.example/v1/me/organizations?cursor=x" },
      });
    };
    await connector.listAccounts?.({ credentials: creds, signal, http } as never);
    expect(seen).toHaveLength(1);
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

  it("trades the refresh token with the app's ID and secret in the form, keeping a new one", async () => {
    sent.length = 0;
    const got = await refreshAccessToken(
      {
        credentials: creds,
        signal,
        http: reply(200, {
          access_token: "new-access",
          refresh_token: "new-refresh",
          expires_in: 3600,
          token_type: "Bearer",
        }),
      },
      () => Date.parse("2026-12-07T12:00:00Z"),
    );
    expect(got).toEqual({
      credentials: { ...creds, accessToken: "new-access", refreshToken: "new-refresh" },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://accounts.snapchat.com/login/oauth2/access_token");
    expect(Object.fromEntries(new URLSearchParams(await sent[0]?.text()))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "demo-refresh-token",
      client_id: "demo-client-id",
      client_secret: "demo-client-secret",
    });
  });

  it("keeps the refresh token when Snap sends none, and asks for a sign-in when refused", async () => {
    const kept = await refreshAccessToken({
      credentials: creds,
      signal,
      http: reply(200, { access_token: "a", expires_in: 3600 }),
    });
    expect(kept.credentials.refreshToken).toBe("demo-refresh-token");
    const call = (status: number) =>
      refreshAccessToken({ credentials: creds, signal, http: reply(status, {}) });
    await expect(call(400)).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(call(401)).rejects.toBeInstanceOf(PermanentError);
    await expect(call(500)).rejects.toBeInstanceOf(TransientError);
    await expect(call(429)).rejects.toBeInstanceOf(RateLimitedError);
  });
});
