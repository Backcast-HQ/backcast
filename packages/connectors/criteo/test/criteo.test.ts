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
  configSchema,
  connector,
  criteoError,
  decimalCount,
  exactAmount,
  refreshAccessToken,
  reportBody,
  spans,
  statsRecords,
  toAdGroupActionsRows,
  toAdGroupReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  TOKEN_URL,
  wholeCount,
} from "../src/index.ts";

const creds = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const signal = new AbortController().signal;

describe("amounts and counts", () => {
  it("keeps amounts exact, from strings or plain numbers, and refuses an exponent", () => {
    expect(exactAmount("27.16", "AdvertiserCost")).toBe("27.16");
    expect(exactAmount(27.16, "AdvertiserCost")).toBe("27.16");
    expect(exactAmount(undefined, "AdvertiserCost")).toBe("0");
    expect(exactAmount("", "AdvertiserCost")).toBe("0");
    expect(() => exactAmount(1e21, "AdvertiserCost")).toThrow(/out of range/);
    expect(() => exactAmount("1,200.00", "AdvertiserCost")).toThrow(/not an amount/);
  });

  it("takes whole counts only, and 0 for a missing one", () => {
    expect(wholeCount("2200", "Displays")).toBe(2200);
    expect(wholeCount(22, "Clicks")).toBe(22);
    expect(wholeCount(null, "Clicks")).toBe(0);
    expect(() => wholeCount("2.5", "Clicks")).toThrow(/not a count/);
    expect(() => wholeCount(-1, "Clicks")).toThrow(/not a count/);
    expect(decimalCount("3", "SalesPc30d")).toBe("3");
    expect(() => decimalCount("-3", "SalesPc30d")).toThrow(/not a count/);
  });
});

describe("report requests", () => {
  it("cuts a window into spans of at most 31 days", () => {
    expect(spans({ from: "2026-01-01", to: "2026-03-05" })).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("asks for one advertiser's days, in the connection's zone and currency, as JSON", () => {
    expect(
      reportBody(
        "ad_set",
        ["Displays"],
        { from: "2026-11-01", to: "2026-11-30" },
        { advertiserId: "100001", currency: "EUR", timeZone: "Europe/Paris" },
      ),
    ).toEqual({
      advertiserIds: "100001",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      format: "json",
      dimensions: ["CampaignId", "Campaign", "AdsetId", "Adset", "Day"],
      metrics: ["Displays"],
      currency: "EUR",
      timezone: "Europe/Paris",
    });
  });

  it("reads each row's ids, names and day, and refuses a row without them", () => {
    const [r] = statsRecords(
      { Rows: [{ CampaignId: 200001, Campaign: "Demo", Day: "2026-11-10T00:00:00", Clicks: "4" }] },
      "campaign",
    );
    expect(r).toMatchObject({ campaignId: "200001", campaignName: "Demo", date: "2026-11-10" });
    expect(statsRecords({}, "campaign")).toEqual([]);
    expect(() =>
      statsRecords({ Rows: [{ CampaignId: "1", Day: "2026-11-10" }] }, "ad_set"),
    ).toThrow(/AdsetId/);
    expect(() => statsRecords({ Rows: [{ CampaignId: "1", Day: "Nov 10" }] }, "campaign")).toThrow(
      /day/,
    );
  });
});

describe("rows", () => {
  const record = (stats: Record<string, string>, over = {}) => ({
    campaignId: "200001",
    campaignName: "Demo",
    adSetId: "300001",
    adSetName: "Set",
    date: "2026-11-10",
    stats,
    ...over,
  });

  it("maps delivery, naming an unnamed campaign or ad set by its id", () => {
    expect(
      toCampaignReportRow(
        record({ Displays: "2200", Clicks: "22", AdvertiserCost: "27.16" }, { campaignName: null }),
        "USD",
      ),
    ).toEqual({
      date: "2026-11-10",
      campaignId: "200001",
      campaignName: "Criteo campaign 200001",
      impressions: 2200,
      clicks: 22,
      spend: "27.16",
      currency: "USD",
    });
    expect(toAdGroupReportRow(record({}, { adSetName: null }), "USD")).toMatchObject({
      adGroupId: "300001",
      adGroupName: "Criteo ad set 300001",
      spend: "0",
    });
  });

  it("keeps post-click and post-view sales apart, each with its revenue, dropping empty ones", () => {
    const stats = {
      SalesPc30d: "3",
      RevenueGeneratedPc30d: "189.99",
      SalesPv24h: "0",
      RevenueGeneratedPv24h: "0",
    };
    expect(toCampaignActionsRows(record(stats), "USD")).toEqual([
      {
        date: "2026-11-10",
        campaignId: "200001",
        actionType: "sales_post_click_30d",
        conversions: "3",
        conversionsValue: "189.99",
        currency: "USD",
      },
    ]);
    expect(
      toAdGroupActionsRows(
        record({ ...stats, SalesPv24h: "2", RevenueGeneratedPv24h: "40.5" }),
        "USD",
      ).map((r) => [r.adGroupId, r.actionType, r.conversions, r.conversionsValue]),
    ).toEqual([
      ["300001", "sales_post_click_30d", "3", "189.99"],
      ["300001", "sales_post_view_24h", "2", "40.5"],
    ]);
  });
});

describe("errors", () => {
  it("sorts Criteo's statuses into the SDK's errors", () => {
    const body = JSON.stringify({ errors: [{ code: "invalid-metric", title: "Bad metric" }] });
    expect(criteoError(429, "", "12")).toBeInstanceOf(RateLimitedError);
    expect(criteoError(401, "", null)).toBeInstanceOf(ReauthRequiredError);
    expect(criteoError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(criteoError(503, "not json", null)).toBeInstanceOf(TransientError);
    const bad = criteoError(400, body, null);
    expect(bad).toBeInstanceOf(PermanentError);
    expect(bad.message).toBe("Criteo 400: invalid-metric, Bad metric");
  });
});

describe("accounts and config", () => {
  const advertisers = {
    data: [
      { id: 100001, type: "Advertiser", attributes: { advertiserName: "Demo Advertiser" } },
      { id: "100002", type: "Advertiser", attributes: {} },
    ],
  };
  const ctx = (sent: Request[]) =>
    testContext({
      config: { advertiserId: "100009", currency: "USD" },
      credentials: creds,
      http: async (req) => {
        sent.push(req);
        return Response.json(advertisers);
      },
    });

  it("lists the consent's advertisers, with no zone of their own, the token in a header", async () => {
    const sent: Request[] = [];
    expect(await connector.listAccounts?.(ctx(sent))).toEqual([
      { id: "100001", name: "Demo Advertiser", timeZone: null, currency: null },
      { id: "100002", name: "Criteo advertiser 100002", timeZone: null, currency: null },
    ]);
    expect(sent[0]?.url).toBe("https://api.criteo.com/2026-07/advertisers/me");
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer demo-access-token");
  });

  it("fails the check for an advertiser the consent doesn't cover", async () => {
    expect(await connector.check(ctx([]))).toEqual({
      ok: false,
      reason: "Criteo advertiser 100009 isn't reachable",
    });
  });

  it("takes a numeric advertiser id and an ISO currency", () => {
    expect(configSchema.parse({ advertiserId: " 100001 ", currency: "USD" })).toEqual({
      advertiserId: "100001",
      currency: "USD",
    });
    expect(() => configSchema.parse({ advertiserId: "a1", currency: "USD" })).toThrow();
    expect(() => configSchema.parse({ advertiserId: "1", currency: "usd" })).toThrow();
  });
});

describe("refresh", () => {
  const reply =
    (status: number, body: unknown, sent: Request[] = []) =>
    async (req: Request): Promise<Response> => {
      sent.push(req);
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    };

  it("trades the refresh token with the app's ID and secret in the form body", async () => {
    const sent: Request[] = [];
    const got = await refreshAccessToken(
      {
        credentials: creds,
        signal,
        http: reply(200, { access_token: "new-access", expires_in: 900 }, sent),
      },
      () => Date.parse("2026-12-01T00:00:00Z"),
    );
    expect(got).toEqual({
      credentials: { ...creds, accessToken: "new-access" },
      expiresAt: "2026-12-01T00:15:00.000Z",
    });
    expect(sent[0]?.url).toBe(TOKEN_URL);
    expect(sent[0]?.headers.get("authorization")).toBeNull();
    expect(Object.fromEntries(new URLSearchParams(await sent[0]?.text()))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "demo-refresh-token",
      client_id: "demo-client-id",
      client_secret: "demo-client-secret",
    });
  });

  it("keeps a replaced refresh token, and asks for consent again when refused", async () => {
    const rotated = await refreshAccessToken({
      credentials: creds,
      signal,
      http: reply(200, { access_token: "a", refresh_token: "r2", expires_in: 900 }),
    });
    expect(rotated.credentials.refreshToken).toBe("r2");
    await expect(
      refreshAccessToken({
        credentials: creds,
        signal,
        http: reply(400, { error: "invalid_grant" }),
      }),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(
      refreshAccessToken({
        credentials: creds,
        signal,
        http: reply(401, { error: "invalid_client" }),
      }),
    ).rejects.toBeInstanceOf(PermanentError);
    await expect(
      refreshAccessToken({ credentials: creds, signal, http: reply(502, "") }),
    ).rejects.toBeInstanceOf(TransientError);
  });
});
