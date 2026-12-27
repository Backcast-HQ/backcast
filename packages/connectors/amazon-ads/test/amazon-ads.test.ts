import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addDecimal,
  amazonError,
  awaitReport,
  type Config,
  connector,
  createReport,
  type Credentials,
  downloadReport,
  forgetRegions,
  parseExact,
  POLL_DELAYS,
  refreshAccessToken,
  reportSpans,
  setSleep,
  toCampaignActionsRows,
  toCampaignReportRow,
  toKeywordRow,
  toSearchTermRows,
} from "../src/index.ts";
import { inflate } from "../src/reports.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const credentials: Credentials = {
  clientId: "amzn1.application-oa2-client.demo",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
  region: "NA",
};
const NA = "https://advertising-api.amazon.com";
const EU = "https://advertising-api-eu.amazon.com";
const FE = "https://advertising-api-fe.amazon.com";
const target = { api: NA, profileId: "1000000000000001" };
const span = { from: "2026-11-08", to: "2026-12-07" };
const spec = { reportTypeId: "spCampaigns", groupBy: ["campaign"], columns: ["date"] };

function context(http: (r: Request) => Promise<Response>, creds: Credentials = credentials) {
  return testContext<Config, Credentials>({
    config: { profileId: "1000000000000001" },
    credentials: creds,
    http,
    accountTimeZone: "America/Los_Angeles",
  });
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

beforeEach(() => forgetRegions());
afterEach(() => setSleep(undefined));

describe("exact numbers", () => {
  it("reads ids past 2^53 and amounts as text, never through a float", () => {
    const parsed = parseExact(
      '[{"campaignId":300000000000000001,"cost":0.1,"sales7d": 12.30,"clicks":3}]',
      ["campaignId", "cost", "sales7d"],
    );
    expect(parsed).toEqual([
      { campaignId: "300000000000000001", cost: "0.1", sales7d: "12.30", clicks: 3 },
    ]);
  });

  it("adds decimal strings exactly", () => {
    expect(addDecimal("7.2", "2.35")).toBe("9.55");
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
    expect(addDecimal("10", "0")).toBe("10");
  });
});

describe("rows", () => {
  const record = {
    date: "2026-12-07",
    campaignId: "300000000000000001",
    campaignName: "Demo Campaign 2",
    campaignStatus: "ENABLED",
    impressions: 100,
    clicks: 4,
    cost: "3.21",
    purchases7d: 2,
    sales7d: "40.00",
    purchases14d: 3,
    sales14d: "60.00",
    unitsSoldClicks7d: 2,
  };

  it("lands a campaign day with 7-day purchases, and the 14-day pair for replay", () => {
    expect(toCampaignReportRow(record, "USD")).toEqual({
      date: "2026-12-07",
      campaignId: "300000000000000001",
      campaignName: "Demo Campaign 2",
      campaignStatus: "ENABLED",
      impressions: 100,
      clicks: 4,
      spend: "3.21",
      purchases7d: 2,
      sales7d: "40.00",
      purchases14d: 3,
      sales14d: "60.00",
      unitsSold7d: 2,
      currency: "USD",
    });
  });

  it("reads a missing count or amount as zero", () => {
    const row = toCampaignReportRow({ date: "2026-12-07", campaignId: 5 }, "EUR");
    expect(row).toMatchObject({ campaignId: "5", spend: "0", purchases7d: 0, campaignName: "" });
  });

  it("makes a purchases action, and none on a day without purchases", () => {
    expect(toCampaignActionsRows(record, "USD")).toEqual([
      {
        date: "2026-12-07",
        campaignId: "300000000000000001",
        actionType: "purchases_7d",
        conversions: "2",
        conversionsValue: "40.00",
        currency: "USD",
      },
    ]);
    expect(toCampaignActionsRows({ ...record, purchases7d: 0, sales7d: "0.00" }, "USD")).toEqual(
      [],
    );
  });

  it("leaves out a targeting record with no keyword text", () => {
    const base = { date: "2026-12-07", campaignId: "1", adGroupId: "2", keywordId: "3" };
    expect(toKeywordRow({ ...base, keyword: "", matchType: "TARGETING_EXPRESSION" }, "USD")).toBe(
      null,
    );
    expect(toKeywordRow({ ...base, keyword: "demo", matchType: "exact" }, "USD")).toMatchObject({
      keywordText: "demo",
      matchType: "EXACT",
    });
  });

  it("sums a search term that matched two keywords of one match type, and drops an overlong one", () => {
    const base = { date: "2026-12-07", campaignId: "1", adGroupId: "2", matchType: "EXACT" };
    const { rows, dropped } = toSearchTermRows(
      [
        {
          ...base,
          searchTerm: "demo",
          impressions: 10,
          clicks: 2,
          cost: "1.10",
          purchases7d: 1,
          sales7d: "9.99",
        },
        {
          ...base,
          searchTerm: "demo",
          impressions: 5,
          clicks: 1,
          cost: "0.25",
          purchases7d: 0,
          sales7d: "0",
        },
        { ...base, searchTerm: "demo", matchType: "PHRASE", clicks: 1, cost: "0.5" },
        { ...base, searchTerm: "x".repeat(1001), clicks: 1 },
        { ...base, searchTerm: "b0demo", matchType: "", keywordType: "TARGETING_EXPRESSION" },
      ],
      "USD",
    );
    expect(dropped).toBe(1);
    expect(rows.map((r) => [r.searchTerm, r.matchType, r.clicks, r.spend, r.sales7d])).toEqual([
      ["demo", "EXACT", 3, "1.35", "9.99"],
      ["demo", "PHRASE", 1, "0.5", "0"],
      ["b0demo", "TARGETING_EXPRESSION", 0, "0", "0"],
    ]);
  });
});

describe("reports", () => {
  it("cuts a window into ranges of at most 31 days", () => {
    expect(reportSpans({ from: "2026-10-01", to: "2026-12-01" })).toEqual([
      { from: "2026-10-01", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-12-01" },
    ]);
  });

  it("asks with the profile's scope and the v3 content type", async () => {
    const { http, requests } = replay([
      {
        method: "POST",
        url: `${NA}/reporting/reports`,
        body: { reportId: "r-1", status: "PENDING" },
      },
    ]);
    await expect(createReport(context(http), target, spec, span)).resolves.toBe("r-1");
    const sent = requests[0];
    expect(sent?.headers.get("amazon-advertising-api-scope")).toBe("1000000000000001");
    expect(sent?.headers.get("amazon-advertising-api-clientid")).toBe(credentials.clientId);
    expect(sent?.headers.get("content-type")).toBe(
      "application/vnd.createasyncreportrequest.v3+json",
    );
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({
      startDate: "2026-11-08",
      endDate: "2026-12-07",
      configuration: { adProduct: "SPONSORED_PRODUCTS", timeUnit: "DAILY", format: "GZIP_JSON" },
    });
  });

  it("picks up the report Amazon is already making for an identical request", async () => {
    const id = "0f0e0d0c-0b0a-4000-8000-000000000042";
    const http = async () =>
      json({ code: "425", detail: `The Request is a duplicate of : ${id}` }, 425);
    await expect(createReport(context(http), target, spec, span)).resolves.toBe(id);
  });

  it("polls until the report is done, then hands back its link", async () => {
    const answers = ["PENDING", "PROCESSING", "COMPLETED"];
    const waits: number[] = [];
    const http = async () =>
      json({ reportId: "r-1", status: answers.shift(), url: "https://s3.example/r-1.gz" });
    const url = await awaitReport(context(http), target, "r-1", async (s) => {
      waits.push(s);
    });
    expect(url).toBe("https://s3.example/r-1.gz");
    expect(waits).toEqual([2, 4]);
  });

  it("gives up for this run when the report is still being made, and fails on a failed one", async () => {
    const pending = async () => json({ reportId: "r-1", status: "PENDING" });
    const sleep = async () => {};
    await expect(awaitReport(context(pending), target, "r-1", sleep)).rejects.toBeInstanceOf(
      TransientError,
    );
    let polls = 0;
    const counted = async () => {
      polls += 1;
      return pending();
    };
    await awaitReport(context(counted), target, "r-1", sleep).catch(() => {});
    expect(polls).toBe(POLL_DELAYS.length + 1);
    const failed = async () =>
      json({ reportId: "r-1", status: "FAILED", failureReason: "Bad column" });
    await expect(awaitReport(context(failed), target, "r-1", sleep)).rejects.toBeInstanceOf(
      PermanentError,
    );
  });

  it("downloads without Amazon's headers, gzipped or already inflated", async () => {
    const sent: Request[] = [];
    const body = '[{"campaignId":300000000000000001,"cost":1.5}]';
    for (const bytes of [new Uint8Array(gzipSync(body)), body]) {
      const http = async (r: Request) => {
        sent.push(r);
        return new Response(bytes);
      };
      await expect(
        downloadReport(context(http), "https://s3.example/r.gz?sig=x", ["campaignId", "cost"]),
      ).resolves.toEqual([{ campaignId: "300000000000000001", cost: "1.5" }]);
    }
    expect(sent.every((r) => r.headers.get("authorization") === null)).toBe(true);
    const expired = async () => new Response("<Error/>", { status: 403 });
    await expect(
      downloadReport(context(expired), "https://s3.example/r.gz", []),
    ).rejects.toBeInstanceOf(TransientError);
  });
});

describe("errors", () => {
  it("sorts Amazon's answers into the SDK's errors", () => {
    expect(amazonError(401, '{"code":"UNAUTHORIZED","details":"Not authorized"}')).toBeInstanceOf(
      ReauthRequiredError,
    );
    expect(amazonError(403, "{}")).toBeInstanceOf(AccessDeniedError);
    const limited = amazonError(429, "{}", "30");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(30);
    expect(amazonError(503, "")).toBeInstanceOf(TransientError);
    expect(amazonError(400, '{"code":"400","detail":"bad column"}').message).toContain(
      "bad column",
    );
    expect(amazonError(400, "{}")).toBeInstanceOf(PermanentError);
  });
});

describe("login", () => {
  it("refreshes at the login's own region and keeps a rotated refresh token", async () => {
    const sent: Request[] = [];
    const http = async (r: Request) => {
      sent.push(r);
      return json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 });
    };
    const ctx = context(http, { ...credentials, region: "EU" });
    const out = await refreshAccessToken(ctx, () => Date.parse("2026-12-07T12:00:00Z"));
    expect(sent[0]?.url).toBe("https://api.amazon.co.uk/auth/o2/token");
    expect(out).toEqual({
      credentials: {
        ...credentials,
        region: "EU",
        accessToken: "new-access",
        refreshToken: "new-refresh",
      },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
  });

  it("asks for a new login when Amazon refuses the refresh token", async () => {
    const http = async () => json({ error: "invalid_grant" }, 400);
    await expect(refreshAccessToken(context(http))).rejects.toBeInstanceOf(ReauthRequiredError);
    const client = async () => json({ error: "invalid_client" }, 401);
    await expect(refreshAccessToken(context(client))).rejects.toBeInstanceOf(PermanentError);
  });

  it("keys a login by its region and Amazon user", async () => {
    const http = async (r: Request) => {
      expect(r.url).toBe("https://api.amazon.com/user/profile");
      return json({ user_id: "amzn1.account.DEMO" });
    };
    await expect(connector.identityKey?.(context(http))).resolves.toBe("NA:amzn1.account.DEMO");
  });

  it("reads the region case-insensitively, and North America when none is given", () => {
    const { region: _, ...rest } = credentials;
    expect(connector.credentialsSchema.parse(rest)).toMatchObject({ region: "NA" });
    expect(connector.credentialsSchema.parse({ ...rest, region: " eu " })).toMatchObject({
      region: "EU",
    });
    expect(() => connector.credentialsSchema.parse({ ...rest, region: "US" })).toThrow();
  });
});

describe("profiles", () => {
  const profile = (id: string) =>
    `{"profileId":${id},"countryCode":"DE","currencyCode":"EUR","timezone":"Europe/Berlin","accountInfo":{"type":"seller","name":"Demo Seller"}}`;

  it("lists advertisers in every region the token opens, leaving out agencies", async () => {
    const recorded = replay(recordings as BodyRecording[]).http;
    const accounts = await connector.listAccounts?.(
      context(async (r) => {
        if (r.url === `${EU}/v2/profiles`) return json(`[${profile("2000000000000001")}]`);
        if (r.url === `${FE}/v2/profiles`) return json({ code: "UNAUTHORIZED" }, 401);
        return recorded(r);
      }),
    );
    expect(accounts).toEqual([
      {
        id: "1000000000000001",
        name: "Demo Seller (US)",
        timeZone: "America/Los_Angeles",
        currency: "USD",
      },
      {
        id: "1000000000000002",
        name: "Demo Seller (CA)",
        timeZone: "America/Los_Angeles",
        currency: "CAD",
      },
      {
        id: "2000000000000001",
        name: "Demo Seller (DE)",
        timeZone: "Europe/Berlin",
        currency: "EUR",
      },
    ]);
  });

  it("fails discovery when the login's own region refuses it", async () => {
    const http = async () => json({ code: "UNAUTHORIZED" }, 401);
    await expect(connector.listAccounts?.(context(http))).rejects.toBeInstanceOf(
      ReauthRequiredError,
    );
  });

  it("finds a profile in another region and asks for its reports there", async () => {
    const seen: string[] = [];
    const http = async (r: Request) => {
      seen.push(`${r.method} ${r.url}`);
      if (r.url === `${NA}/v2/profiles`) return json("[]");
      if (r.url === `${EU}/v2/profiles`) return json(`[${profile("1000000000000001")}]`);
      if (r.url === `${EU}/reporting/reports`) return json({ reportId: "r-eu", status: "PENDING" });
      if (r.url === `${EU}/reporting/reports/r-eu`) {
        return json({ reportId: "r-eu", status: "COMPLETED", url: "https://s3.example/eu.gz" });
      }
      if (r.url === "https://s3.example/eu.gz") return new Response("[]");
      throw new Error(`unexpected ${r.url}`);
    };
    const ctx = context(http);
    expect(await connector.describeAccount?.(ctx)).toMatchObject({
      timeZone: "Europe/Berlin",
      currency: "EUR",
    });
    const stream = connector.streams.find((s) => s.name === "campaign_report_daily");
    await stream?.read(ctx, { window: span, mode: "incremental", state: null });
    // The remembered region is asked first on the second lookup.
    expect(seen.filter((s) => s.endsWith("/v2/profiles"))).toEqual([
      `GET ${NA}/v2/profiles`,
      `GET ${EU}/v2/profiles`,
      `GET ${EU}/v2/profiles`,
    ]);
    expect(seen).toContain(`POST ${EU}/reporting/reports`);
  });

  it("says a profile no region lists isn't reachable", async () => {
    const http = async (r: Request) =>
      r.url === `${NA}/v2/profiles` ? json("[]") : json({ code: "UNAUTHORIZED" }, 401);
    await expect(connector.check(context(http))).resolves.toEqual({
      ok: false,
      reason: expect.stringContaining("isn't reachable"),
    });
    await expect(connector.describeAccount?.(context(http))).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
});

describe("streams over the fixtures", () => {
  const read = async (name: string) => {
    const stream = connector.streams.find((s) => s.name === name);
    if (!stream) throw new Error(name);
    const ctx = context(replay(recordings as BodyRecording[]).http);
    const { rows } = await stream.read(ctx, { window: span, mode: "incremental", state: null });
    return rows as unknown as Record<string, unknown>[];
  };

  it("keeps a campaign id past 2^53 exact", async () => {
    const rows = await read("campaign_report_daily");
    expect(rows.map((r) => r.campaignId)).toContain("300000000000000001");
  });

  it("lands purchases only for campaigns that had them", async () => {
    const rows = await read("campaign_actions_daily");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ campaignId: "144000000000001", conversionsValue: "89.85" });
  });

  it("sums duplicated search terms per ad group", async () => {
    const rows = await read("search_term_report_daily");
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.searchTerm === "demo widget")).toMatchObject({
      clicks: 8,
      spend: "9.55",
    });
  });
});

describe("report inflation", () => {
  it("gunzips a report and passes an inflated one through", () => {
    const json = '[{"impressions":1}]';
    expect(inflate(new Uint8Array(gzipSync(json)))).toBe(json);
    expect(inflate(new TextEncoder().encode(json))).toBe(json);
  });

  it("refuses a report that inflates past the limit", () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(1024 * 1024)));
    expect(() => inflate(bomb, 64 * 1024)).toThrow(PermanentError);
  });
});
