import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  decimalCount,
  idOf,
  MAX_DAYS_PER_REPORT,
  microAmount,
  pinterestError,
  readReportSpan,
  refreshAccessToken,
  reportBody,
  reportingZone,
  reportRecords,
  spans,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replayHttp } from "./replay.ts";

const all = recordings as BodyRecording[];
const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const ACCOUNT = "549700000001";

function context(http: (req: Request) => Promise<Response>, accountTimeZone = "America/Denver") {
  return testContext({ config: { adAccountId: ACCOUNT }, credentials, http, accountTimeZone });
}

function watching(http: (req: Request) => Promise<Response>) {
  const seen: Request[] = [];
  return {
    seen,
    http: (req: Request) => {
      seen.push(req.clone());
      return http(req);
    },
  };
}

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

const NEWEST = { from: "2026-11-08", to: "2026-12-07" };
const read = (name: string, http = replayHttp(all)) =>
  stream(name).read(context(http), {
    window: NEWEST,
    mode: "incremental",
    state: null,
  });

describe("pinterest amounts and ids", () => {
  it("moves micro-units' point, never through a float", () => {
    expect(microAmount(43170000, "spend")).toBe("43.17");
    expect(microAmount("12345678", "spend")).toBe("12.345678");
    expect(microAmount(0, "spend")).toBe("0");
    expect(microAmount(undefined, "spend")).toBe("0");
    // 9,007,199,254.740991 in micros: past a float's exact cents once divided.
    expect(microAmount("9007199254740991", "spend")).toBe("9007199254.740991");
  });

  it("rounds a stray fraction of a micro, and refuses what isn't an amount", () => {
    expect(microAmount(12345678.4, "spend")).toBe("12.345678");
    expect(microAmount("1500000.0", "spend")).toBe("1.5");
    expect(() => microAmount("n/a", "spend")).toThrow(/not an amount/);
    expect(() => microAmount(1e25, "spend")).toThrow(/out of range/);
  });

  it("takes ids as text, and a number only while it's exact", () => {
    expect(idOf(626700000001, "CAMPAIGN_ID")).toBe("626700000001");
    expect(idOf("626700000003", "CAMPAIGN_ID")).toBe("626700000003");
    // Past 2^53 a JSON number has already lost digits.
    expect(() => idOf(JSON.parse("626700000000000001"), "CAMPAIGN_ID")).toThrow(/lost digits/);
    expect(() => idOf(null, "CAMPAIGN_ID")).toThrow(/not an id/);
  });

  it("keeps conversion counts exact and never negative", () => {
    expect(decimalCount(3, "TOTAL_CHECKOUT")).toBe("3");
    expect(decimalCount("2.5", "TOTAL_CHECKOUT")).toBe("2.5");
    expect(() => decimalCount(-1, "TOTAL_CHECKOUT")).toThrow(/not a count/);
  });
});

describe("pinterest rows", () => {
  it("reads a campaign-day's paid delivery, with saves and outbound clicks", () => {
    const row = toCampaignReportRow(
      {
        DATE: "2026-12-05",
        CAMPAIGN_ID: 626700000001,
        CAMPAIGN_NAME: "Demo Campaign 1",
        CAMPAIGN_OBJECTIVE_TYPE: "WEB_CONVERSION",
        IMPRESSION_1: 4000,
        CLICKTHROUGH_1: 60,
        SPEND_IN_MICRO_DOLLAR: 43170000,
        OUTBOUND_CLICK_1: 30,
        REPIN_1: 12,
        ENGAGEMENT_1: 110,
      },
      "USD",
    );
    expect(row).toEqual({
      date: "2026-12-05",
      campaignId: "626700000001",
      campaignName: "Demo Campaign 1",
      objective: "WEB_CONVERSION",
      impressions: 4000,
      clicks: 60,
      spend: "43.17",
      outboundClicks: 30,
      saves: 12,
      engagements: 110,
      currency: "USD",
    });
  });

  it("reads a column a record leaves out as 0, and a blank name as blank", () => {
    const row = toCampaignReportRow({ DATE: "2026-12-05", CAMPAIGN_ID: "626700000003" }, "USD");
    expect(row).toMatchObject({ campaignName: "", impressions: 0, spend: "0", saves: 0 });
    expect(row).not.toHaveProperty("objective");
  });

  it("makes one row per conversion type with a count or a value, valued exactly", () => {
    const rows = toCampaignActionsRows(
      {
        DATE: "2026-12-05",
        CAMPAIGN_ID: 626700000001,
        TOTAL_CHECKOUT: 2,
        TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: 189990000,
        TOTAL_ADD_TO_CART: 0,
        TOTAL_ADD_TO_CART_VALUE_IN_MICRO_DOLLAR: 0,
        TOTAL_LEAD: 1,
      },
      "USD",
    );
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        campaignId: "626700000001",
        actionType: "checkout",
        conversions: "2",
        conversionsValue: "189.99",
        currency: "USD",
      },
      {
        date: "2026-12-05",
        campaignId: "626700000001",
        actionType: "lead",
        conversions: "1",
        conversionsValue: "0",
        currency: "USD",
      },
    ]);
  });

  it("files ad groups and ads under their parents, naming an unnamed ad by its id", () => {
    const base = {
      DATE: "2026-12-05",
      CAMPAIGN_ID: 626700000002,
      AD_GROUP_ID: 626800000021,
      IMPRESSION_1: 10,
      SPEND_IN_MICRO_DOLLAR: 1000000,
    };
    expect(toAdGroupReportRow({ ...base, AD_GROUP_NAME: "Demo Ad Group 2" }, "USD")).toMatchObject({
      campaignId: "626700000002",
      adGroupId: "626800000021",
      adGroupName: "Demo Ad Group 2",
      spend: "1",
    });
    expect(toAdReportRow({ ...base, AD_ID: 687200000211, AD_NAME: "" }, "USD")).toMatchObject({
      adId: "687200000211",
      adName: "Pinterest ad 687200000211",
    });
    expect(toAdActionsRows({ ...base, AD_ID: 687200000211, TOTAL_SIGNUP: 1 }, "USD")).toMatchObject(
      [{ adGroupId: "626800000021", adId: "687200000211", actionType: "signup" }],
    );
  });
});

describe("pinterest reports", () => {
  it("cuts a window into spans Pinterest accepts", () => {
    expect(spans({ from: "2026-01-01", to: "2026-12-31" })).toEqual([
      { from: "2026-01-01", to: "2026-07-05" },
      { from: "2026-07-06", to: "2026-12-31" },
    ]);
    expect(MAX_DAYS_PER_REPORT).toBe(186);
  });

  it("reports in the account's zone, or Pinterest's UTC for an account without one", () => {
    expect(reportingZone("America/Denver")).toBe("AD_ACCOUNT_TIME_ZONE");
    expect(reportingZone("UTC")).toBe("PINTEREST_TIME_ZONE");
  });

  it("takes a report grouped by entity, or a plain list of rows", () => {
    expect(reportRecords({ "1": [{ a: 1 }], "2": [{ a: 2 }, { a: 3 }] })).toHaveLength(3);
    expect(reportRecords([{ a: 1 }])).toHaveLength(1);
    expect(reportRecords({})).toEqual([]);
  });

  it("waits for a report to finish, then fetches its file without the token", async () => {
    const statuses = ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"];
    const file = "https://reports.example/demo.json?X-Amz-Signature=demo";
    const { seen, http } = watching(async (req) => {
      if (req.method === "POST")
        return Response.json({ token: "t-1", report_status: "IN_PROGRESS" });
      if (req.url === file) return Response.json({ "1": [{ DATE: "2026-12-05" }] });
      return Response.json({ report_status: statuses.shift(), url: file });
    });
    const waits: number[] = [];
    const body = reportBody("campaign", ["CAMPAIGN_ID"], NEWEST, "AD_ACCOUNT_TIME_ZONE");
    const rows = await readReportSpan(context(http), ACCOUNT, body, async (ms) => {
      waits.push(ms);
    });
    expect(rows).toEqual([{ DATE: "2026-12-05" }]);
    expect(waits).toEqual([2_000, 4_000]);
    const [post, ...rest] = seen;
    expect(post?.url).toBe(`https://api.pinterest.com/v5/ad_accounts/${ACCOUNT}/reports`);
    expect(JSON.parse(await (post as Request).text())).toMatchObject({
      granularity: "DAY",
      level: "CAMPAIGN",
      report_format: "JSON",
      click_window_days: 30,
      view_window_days: 1,
    });
    expect(rest[0]?.headers.get("authorization")).toBe("Bearer demo-access-token");
    expect(rest.at(-1)?.url).toBe(file);
    expect(rest.at(-1)?.headers.get("authorization")).toBeNull();
  });

  it("fails transiently on a report Pinterest couldn't build, or a link that lapsed", async () => {
    const failed = async (req: Request) =>
      req.method === "POST"
        ? Response.json({ token: "t-1" })
        : Response.json({ report_status: "FAILED" });
    const body = reportBody("campaign", ["CAMPAIGN_ID"], NEWEST, "AD_ACCOUNT_TIME_ZONE");
    await expect(readReportSpan(context(failed), ACCOUNT, body)).rejects.toBeInstanceOf(
      TransientError,
    );
    const lapsed = async (req: Request) => {
      if (req.method === "POST") return Response.json({ token: "t-1" });
      if (req.url.startsWith("https://reports.example")) return new Response("", { status: 403 });
      return Response.json({ report_status: "FINISHED", url: "https://reports.example/x.json" });
    };
    await expect(readReportSpan(context(lapsed), ACCOUNT, body)).rejects.toBeInstanceOf(
      TransientError,
    );
  });
});

describe("pinterest streams", () => {
  it("loads the newest window's campaigns from the fixtures", async () => {
    const { rows } = await read("campaign_report_daily");
    expect(rows).toHaveLength(7);
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: "2026-12-05",
        campaignId: "626700000003",
        campaignName: "",
        spend: "12.345678",
      }),
    );
  });

  it("drops conversion types with nothing, and campaign-days with no conversions", async () => {
    const { rows } = await read("campaign_actions_daily");
    const types = rows.map((r) => (r as unknown as { actionType: string }).actionType);
    expect(types.filter((t) => t === "checkout")).toHaveLength(3);
    expect(types.filter((t) => t === "signup")).toHaveLength(1);
    // Demo Campaign 2's leads on two of the three days.
    expect(types.filter((t) => t === "lead")).toHaveLength(2);
  });

  it("leaves out an ad group Pinterest can't file under a campaign, and logs it", async () => {
    const ctx = context(replayHttp(all));
    const { rows } = await stream("ad_group_report_daily").read(ctx, {
      window: NEWEST,
      mode: "incremental",
      state: null,
    });
    expect(rows).toHaveLength(6);
    expect(ctx.logs.at(-1)?.fields).toMatchObject({ unfiled: 1 });
  });
});

describe("pinterest accounts and logins", () => {
  it("lists every ad account across pages, an account without a zone in UTC", async () => {
    const { accounts, rejected } = await discoverAccounts(connector, context(replayHttp(all)));
    expect(rejected).toEqual([]);
    expect(accounts).toEqual([
      {
        id: ACCOUNT,
        name: "Demo Ad Account",
        timeZone: "America/Denver",
        currency: "USD",
      },
      {
        id: "549700000002",
        name: "Demo Shared Account",
        timeZone: "UTC",
        currency: "GBP",
      },
    ]);
  });

  it("keys a login by the Pinterest user", async () => {
    expect(await loginIdentity(connector, context(replayHttp(all)))).toBe("1000000000000001");
  });

  it("sorts Pinterest's answers into SDK errors", () => {
    expect(pinterestError(429, "{}", "30")).toBeInstanceOf(RateLimitedError);
    expect(pinterestError(401, '{"code":2,"message":"Authentication failed."}', null)).toEqual(
      new ReauthRequiredError("Pinterest 401: code 2, Authentication failed."),
    );
    expect(pinterestError(403, "{}", null)).toBeInstanceOf(AccessDeniedError);
    expect(pinterestError(404, "{}", null)).toBeInstanceOf(AccessDeniedError);
    expect(pinterestError(503, "", null)).toBeInstanceOf(TransientError);
    expect(pinterestError(400, '{"code":1,"message":"Invalid parameters."}', null)).toBeInstanceOf(
      PermanentError,
    );
  });

  it("fails its check, rather than throwing, for an account the user can't see", async () => {
    const refused = async () =>
      new Response(JSON.stringify({ code: 2908, message: "Not found." }), { status: 404 });
    const out = await connector.check(context(refused));
    expect(out).toEqual({ ok: false, reason: "Pinterest 404: code 2908, Not found." });
  });

  it("refreshes with the app's Basic header, and keeps the rotated refresh token", async () => {
    const { seen, http } = watching(async () =>
      Response.json({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 2_592_000,
        token_type: "bearer",
      }),
    );
    const out = await refreshAccessToken(context(http), () => Date.parse("2026-12-07T00:00:00Z"));
    expect(out.credentials).toEqual({
      ...credentials,
      accessToken: "new-access",
      refreshToken: "new-refresh",
    });
    expect(out.expiresAt).toBe("2027-01-06T00:00:00.000Z");
    const req = seen[0] as Request;
    expect(req.url).toBe("https://api.pinterest.com/v5/oauth/token");
    expect(req.headers.get("authorization")).toBe(
      `Basic ${btoa("demo-client-id:demo-client-secret")}`,
    );
    const body = new URLSearchParams(await req.text());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("demo-refresh-token");
  });

  it("asks for a new sign-in when Pinterest refuses the refresh token", async () => {
    const refused = async () => new Response('{"code":1,"message":"Invalid"}', { status: 400 });
    await expect(refreshAccessToken(context(refused))).rejects.toBeInstanceOf(ReauthRequiredError);
    const badApp = async () => new Response("{}", { status: 401 });
    await expect(refreshAccessToken(context(badApp))).rejects.toBeInstanceOf(PermanentError);
  });
});
