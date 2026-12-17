import {
  AccessDeniedError,
  discoverAccounts,
  isTimeZone,
  loginIdentity,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import {
  capSearchTerms,
  connector,
  csvRecords,
  decimalCell,
  firstZipEntry,
  forgetAccounts,
  goalCategory,
  ianaZone,
  microsoftAdsError,
  parseCsv,
  refreshAccessToken,
  reportRequest,
  reportText,
  runReport,
  TIME_ZONES,
  toCampaignRow,
  toCode,
  toSearchTerm,
  type GoalRow,
  type SearchTermRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type Fixtures, replay, zipOf } from "./replay.ts";

const fixtures = recordings as Fixtures;
const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  developerToken: "demo-developer-token",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

function context(
  http: (req: Request) => Promise<Response>,
  config: { accountId: string; customerId?: string } = {
    accountId: "130000001",
    customerId: "920000002",
  },
) {
  return testContext({ config, credentials, http, accountTimeZone: "America/Chicago" });
}

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

const window = { from: "2026-11-07", to: "2026-12-07" };
async function read<R = Record<string, unknown>>(name: string, ctx: ReturnType<typeof context>) {
  const { rows } = await stream(name).read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as R[] };
}

beforeEach(() => forgetAccounts());

describe("report files", () => {
  it("reads the CSV out of a zipped report, without its byte order mark", () => {
    const csv = '\uFEFF"TimePeriod","Spend"\r\n"2026-12-01","1.5"\r\n';
    const zip = zipOf("report.csv", csv);
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(firstZipEntry(zip))).toBe(csv);
    expect(reportText(zip)).toBe(csv.slice(1));
    expect(reportText(new TextEncoder().encode("plain"))).toBe("plain");
  });

  it("parses quoted fields with commas, doubled quotes and line breaks", () => {
    expect(parseCsv('"a","b, c"\r\n"say ""hi""","line\nbreak"\r\n\r\n')).toEqual([
      ["a", "b, c"],
      ['say "hi"', "line\nbreak"],
    ]);
    expect(csvRecords('"A","B"\n"1","2"\n')).toEqual([{ A: "1", B: "2" }]);
    expect(() => csvRecords('"A","B"\n"1"\n')).toThrow(/1 fields where the header has 2/);
  });
});

describe("rows", () => {
  it("keeps amounts exact and reads Microsoft's words as codes", () => {
    expect(decimalCell("1,034.880")).toBe("1034.88");
    expect(decimalCell("")).toBe("0");
    expect(decimalCell("--")).toBe("0");
    expect(decimalCell("000012.500")).toBe("12.5");
    expect(decimalCell("100.00")).toBe("100");
    expect(decimalCell("-0.0")).toBe("0");
    expect(decimalCell("0.50")).toBe("0.5");
    // A long run of zeros is read in linear time.
    expect(decimalCell("0".repeat(100_000))).toBe("0");
    expect(decimalCell("12.34%")).toBe("12.34");
    expect(() => decimalCell("1.2e3")).toThrow();
    expect(toCode("Search & content")).toBe("SEARCH_AND_CONTENT");
    expect(toCode("Performance max")).toBe("PERFORMANCE_MAX");
    expect(toCode("DynamicSearchAds")).toBe("DYNAMIC_SEARCH_ADS");
    expect(toCode("")).toBe("");
  });

  it("names a campaign Microsoft sends no name for", () => {
    const row = toCampaignRow({
      TimePeriod: "2026-12-02",
      CampaignId: "140000003",
      CampaignName: "",
      CampaignStatus: "Deleted",
      CampaignType: "Performance max",
      CurrencyCode: "USD",
      Impressions: "300",
      Clicks: "4",
      Spend: "3.10",
      ConversionsQualified: "0.00",
      Revenue: "0.00",
      AllConversionsQualified: "0.00",
      AllRevenue: "0.00",
      ViewThroughConversionsQualified: "",
    });
    expect(row).toMatchObject({
      campaignName: "Microsoft Ads campaign 140000003",
      campaignType: "PERFORMANCE_MAX",
      spend: "3.1",
      viewThroughConversions: "0",
    });
  });

  it("classifies goal categories as Backcast's, and anything else as DEFAULT", () => {
    expect(goalCategory("Purchase")).toBe("PURCHASE");
    expect(goalCategory("SubmitLeadForm")).toBe("SUBMIT_LEAD_FORM");
    expect(goalCategory("Other")).toBe("DEFAULT");
    expect(goalCategory(undefined)).toBe("DEFAULT");
    expect(goalCategory("toString")).toBe("DEFAULT");
  });

  it("maps every Microsoft time zone to a real IANA zone, and the default to Pacific", () => {
    for (const zone of Object.values(TIME_ZONES)) expect(isTimeZone(zone)).toBe(true);
    expect(Object.keys(TIME_ZONES)).toHaveLength(75);
    expect(ianaZone("EasternTimeUSCanada")).toBe("America/New_York");
    expect(ianaZone(null)).toBe("America/Los_Angeles");
    expect(ianaZone("SomewhereNew")).toBeNull();
  });
});

describe("search terms", () => {
  const term = (searchTerm: string, spend: string, impressions: number) =>
    toSearchTerm(
      {
        TimePeriod: "2026-12-01",
        CampaignId: "1",
        AdGroupId: "2",
        SearchQuery: searchTerm,
        DeliveredMatchType: "Exact",
        Impressions: String(impressions),
        Clicks: "1",
        Spend: spend,
        ConversionsQualified: "0",
        Revenue: "0",
        AllConversionsQualified: "0",
        AllRevenue: "0",
      },
      "USD",
    );

  it("sums a term's rows, keeps the top terms and folds the rest into (other)", () => {
    const rows = capSearchTerms(
      [
        term("a", "5.00", 10),
        term("a", "1.50", 5),
        term("b", "0.10", 1),
        term("c", "0.20", 2),
        term("", "0.30", 3),
      ],
      1,
    );
    expect(rows.map((r) => [r.kind, r.searchTerm, r.spend, r.impressions])).toEqual([
      ["term", "a", "6.5", 15],
      ["other", "(other)", "0.6", 6],
    ]);
    expect(rows[1]?.matchType).toBe("");
  });
});

describe("streams", () => {
  it("reads campaigns, summing a campaign's split rows and naming deleted ones", async () => {
    const { rows } = await read("campaign_performance_daily", context(replay(fixtures).http));
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        campaignId: "140000002",
        campaignType: "SHOPPING",
        spend: "1034.88",
        conversions: "7.25",
        conversionsValue: "1240.1",
        viewThroughConversions: "1.5",
        currency: "USD",
      }),
    );
  });

  it("sends the developer token, customer and account on report calls, and no token to the file host", async () => {
    const { http, seen } = replay(fixtures);
    await read("ad_group_daily", context(http));
    const submit = seen.find((s) => s.url.endsWith("/GenerateReport/Submit"));
    expect(submit?.headers.get("DeveloperToken")).toBe("demo-developer-token");
    expect(submit?.headers.get("Authorization")).toBe("Bearer demo-access-token");
    expect(submit?.headers.get("CustomerId")).toBe("920000002");
    expect(submit?.headers.get("CustomerAccountId")).toBe("130000001");
    const download = seen.find((s) => s.method === "GET");
    expect(download?.headers.get("Authorization")).toBeNull();
    expect(download?.headers.get("DeveloperToken")).toBeNull();
    for (const s of seen) expect(s.url).not.toContain("demo-access-token");
  });

  it("reads the customer from the account when the config doesn't name it", async () => {
    const { http, seen } = replay(fixtures);
    await read("keyword_daily", context(http, { accountId: "130000001" }));
    expect(seen[0]?.url).toMatch(/\/Account\/Query$/);
    expect(seen[1]?.headers.get("CustomerId")).toBe("920000002");
  });

  it("classifies goals by their category and takes the account's currency", async () => {
    const { rows } = await read<GoalRow>("conversion_goal_daily", context(replay(fixtures).http));
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        campaignId: "140000001",
        goalId: "55000002",
        goalName: "Demo Newsletter Signup",
        goalCategory: "SIGNUP",
        conversions: "1.5",
        conversionsValue: "17.5",
        primaryConversions: "0",
        currency: "USD",
      }),
    );
    expect(rows.filter((r) => r.goalCategory === "PURCHASE")).toHaveLength(3);
  });

  it("leaves goals DEFAULT when Microsoft refuses the goals call", async () => {
    const refused = {
      ...fixtures,
      customer: fixtures.customer.map((c) =>
        c.url.endsWith("/ConversionGoals/QueryByIds")
          ? {
              ...c,
              status: 400,
              body: {
                TrackingId: "demo",
                Type: "ApiFaultDetail",
                OperationErrors: [
                  { Code: 201, ErrorCode: "ApiInputValidationError", Message: "x" },
                ],
              },
            }
          : c,
      ),
    };
    const ctx = context(replay(refused).http);
    const { rows } = await read<GoalRow>("conversion_goal_daily", ctx);
    expect(new Set(rows.map((r) => r.goalCategory))).toEqual(new Set(["DEFAULT"]));
    expect(ctx.logs.map((l) => l.message)).toContain("microsoft-ads goal categories unavailable");
  });

  it("reads search terms in weeks, summed and capped", async () => {
    const { http, seen } = replay(fixtures);
    const { rows } = await read<SearchTermRow>("search_term_daily", context(http));
    expect(seen.filter((s) => s.url.endsWith("/Submit"))).toHaveLength(5);
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-01",
        searchTerm: "demo store",
        matchType: "EXACT",
        impressions: 650,
        spend: "23.17",
      }),
    );
    expect(rows.map((r) => r.searchTerm)).toContain('demo store, shoes "red"');
  });
});

describe("reports", () => {
  const account = { customerId: "920000002", accountId: "130000001" };

  it("asks for a daily CSV over the window, without header or footer", () => {
    expect(
      reportRequest("CampaignPerformanceReportRequest", ["TimePeriod"], "130000001", {
        from: "2026-11-07",
        to: "2026-12-07",
      }),
    ).toMatchObject({
      ReportRequest: {
        Type: "CampaignPerformanceReportRequest",
        Format: "Csv",
        FormatVersion: "2.0",
        ExcludeReportHeader: true,
        ExcludeReportFooter: true,
        ExcludeColumnHeaders: false,
        Aggregation: "Daily",
        Scope: { AccountIds: ["130000001"] },
        Time: {
          CustomDateRangeStart: { Day: 7, Month: 11, Year: 2026 },
          CustomDateRangeEnd: { Day: 7, Month: 12, Year: 2026 },
        },
      },
    });
  });

  function polling(statuses: unknown[], file?: Uint8Array) {
    let polls = 0;
    const http = async (req: Request) => {
      if (req.url.endsWith("/Submit")) return Response.json({ ReportRequestId: "r-1" });
      if (req.url.endsWith("/Poll")) {
        return Response.json({
          ReportRequestStatus: statuses[Math.min(polls++, statuses.length - 1)],
        });
      }
      return new Response(file ?? new Uint8Array(), { status: file ? 200 : 403 });
    };
    return { http, polls: () => polls };
  }

  it("polls until the report is ready", async () => {
    const waits: number[] = [];
    const zip = zipOf("r.csv", '"TimePeriod","Spend"\r\n"2026-12-01","1.00"\r\n');
    const { http, polls } = polling(
      [
        { Status: "Pending", ReportDownloadUrl: null },
        { Status: "Pending", ReportDownloadUrl: null },
        { Status: "Success", ReportDownloadUrl: "https://download.example/r.zip" },
      ],
      zip,
    );
    const rows = await runReport(
      context(http),
      account,
      "CampaignPerformanceReportRequest",
      ["TimePeriod", "Spend"],
      window,
      { sleep: async (ms) => void waits.push(ms) },
    );
    expect(rows).toEqual([{ TimePeriod: "2026-12-01", Spend: "1.00" }]);
    expect(polls()).toBe(3);
    expect(waits).toEqual([1_000, 2_000]);
  });

  it("is no rows when Microsoft has no data, and retries a report that failed or expired", async () => {
    const none = polling([{ Status: "Success", ReportDownloadUrl: null }]);
    const sleep = async () => {};
    const run = (http: (req: Request) => Promise<Response>, columns = ["TimePeriod"]) =>
      runReport(context(http), account, "CampaignPerformanceReportRequest", columns, window, {
        sleep,
      });
    expect(await run(none.http)).toEqual([]);
    await expect(run(polling([{ Status: "Error", ReportDownloadUrl: null }]).http)).rejects.toThrow(
      TransientError,
    );
    const expired = polling([
      { Status: "Success", ReportDownloadUrl: "https://download.example/x" },
    ]);
    await expect(run(expired.http)).rejects.toThrow(TransientError);
    const changed = polling(
      [{ Status: "Success", ReportDownloadUrl: "https://download.example/x" }],
      zipOf("r.csv", '"TimePeriod"\r\n"2026-12-01"\r\n'),
    );
    await expect(run(changed.http, ["TimePeriod", "Spend"])).rejects.toThrow(PermanentError);
  });

  it("gives up waiting after its timeout", async () => {
    let clock = 0;
    const { http } = polling([{ Status: "Pending", ReportDownloadUrl: null }]);
    await expect(
      runReport(
        context(http),
        account,
        "CampaignPerformanceReportRequest",
        ["TimePeriod"],
        window,
        {
          sleep: async (ms) => void (clock += ms),
          now: () => clock,
        },
      ),
    ).rejects.toThrow(/wasn't ready in time/);
  });
});

describe("errors", () => {
  const ad = (code: number) =>
    JSON.stringify({
      TrackingId: "demo",
      Type: "AdApiFaultDetail",
      Errors: [{ Code: code, Detail: null, ErrorCode: "X", Message: "m" }],
    });

  it("sorts Microsoft's fault codes into the SDK's errors", () => {
    expect(microsoftAdsError(401, ad(109))).toBeInstanceOf(ReauthRequiredError);
    expect(microsoftAdsError(500, ad(105))).toBeInstanceOf(ReauthRequiredError);
    expect(microsoftAdsError(403, ad(106))).toBeInstanceOf(AccessDeniedError);
    expect(microsoftAdsError(400, ad(1001))).toBeInstanceOf(AccessDeniedError);
    const rate = microsoftAdsError(429, ad(117));
    expect(rate).toBeInstanceOf(RateLimitedError);
    expect((rate as RateLimitedError).retryAfterSeconds).toBe(60);
    expect(microsoftAdsError(400, ad(207))).toBeInstanceOf(RateLimitedError);
    expect(microsoftAdsError(500, ad(0))).toBeInstanceOf(TransientError);
    expect(microsoftAdsError(503, "<html>")).toBeInstanceOf(TransientError);
    expect(microsoftAdsError(400, ad(2018))).toBeInstanceOf(PermanentError);
    const op = JSON.stringify({
      Type: "ApiFaultDetail",
      BatchErrors: [],
      OperationErrors: [{ Code: 2003, Details: "d", ErrorCode: "X", Message: "no" }],
    });
    expect(microsoftAdsError(400, op).message).toContain("2003");
  });

  it("says no when the account can't be opened", async () => {
    const http = async () => new Response(ad(106), { status: 400 });
    expect(await connector.check(context(http))).toMatchObject({ ok: false });
  });
});

describe("logins and accounts", () => {
  it("refreshes, keeping the rotated refresh token, and asks for a reconnect on invalid_grant", async () => {
    const { http, seen } = replay(fixtures);
    const { credentials: next, expiresAt } = await refreshAccessToken(
      { credentials, http, signal: new AbortController().signal },
      () => Date.parse("2026-12-07T12:00:00Z"),
    );
    expect(next).toEqual({
      ...credentials,
      accessToken: "demo-access-token-2",
      refreshToken: "demo-refresh-token-2",
    });
    expect(expiresAt).toBe("2026-12-07T12:59:59.000Z");
    const form = new URLSearchParams(seen[0]?.body);
    expect(seen[0]?.url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("scope")).toBe("https://ads.microsoft.com/msads.manage offline_access");

    const refuse = (status: number, error: string) => async () =>
      Response.json({ error, error_description: "AADSTS70008: expired" }, { status });
    const signal = new AbortController().signal;
    await expect(
      refreshAccessToken({ credentials, http: refuse(400, "invalid_grant"), signal }),
    ).rejects.toThrow(ReauthRequiredError);
    await expect(
      refreshAccessToken({ credentials, http: refuse(401, "invalid_client"), signal }),
    ).rejects.toThrow(PermanentError);
    await expect(
      refreshAccessToken({ credentials, http: refuse(503, "temporarily_unavailable"), signal }),
    ).rejects.toThrow(TransientError);
  });

  it("keys the login by the Microsoft Advertising user and lists the accounts it reaches", async () => {
    const ctx = context(replay(fixtures).http);
    expect(await loginIdentity(connector, ctx)).toBe("910000001");
    const { accounts } = await discoverAccounts(connector, ctx);
    expect(accounts).toEqual([
      {
        id: "130000001",
        name: "Demo Store Search",
        timeZone: "America/Chicago",
        currency: "USD",
        parentId: "920000002",
      },
      {
        id: "130000002",
        name: "Microsoft Ads F200DEMO",
        timeZone: "Europe/Berlin",
        currency: "EUR",
        parentId: "920000003",
      },
    ]);
  });
});
