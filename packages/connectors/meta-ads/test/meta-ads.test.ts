import { createHmac } from "node:crypto";
import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetUsage, graphUrl, TooMuchDataError } from "../src/client.ts";
import { forgetAsyncReports } from "../src/insights.ts";
import {
  connector,
  metaError,
  PAGE_SIZES,
  readInsights,
  readUsage,
  toCampaignActionsRows,
  toCampaignInsightsRow,
  UsageGuard,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const all = recordings as Recording[];
const credentials = { accessToken: "demo-access-token" };
const window = { from: "2026-11-10", to: "2026-12-07" };

beforeEach(() => {
  forgetUsage();
  forgetAsyncReports();
});

function context(http: (req: Request) => Promise<Response>, creds = credentials) {
  return testContext({
    config: { adAccountId: "act_1234567890" },
    credentials: creds,
    http,
    accountTimeZone: "America/Denver",
  });
}

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

/** Records every request, then answers from the fixtures. */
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

const graphFailure = (code: number, message = "", subcode?: number) =>
  JSON.stringify({
    error: {
      message,
      type: "OAuthException",
      code,
      ...(subcode ? { error_subcode: subcode } : {}),
      fbtrace_id: "DemoTrace",
    },
  });

describe("rows", () => {
  it("keeps spend exact and counts whole", () => {
    const row = toCampaignInsightsRow({
      campaign_id: "1",
      campaign_name: "Demo Campaign 1",
      impressions: "5120",
      clicks: "143",
      spend: "87.42",
      account_currency: "EUR",
      date_start: "2026-12-05",
      date_stop: "2026-12-05",
    });
    expect(row).toEqual({
      date: "2026-12-05",
      campaignId: "1",
      campaignName: "Demo Campaign 1",
      impressions: 5120,
      clicks: 143,
      spend: "87.42",
      currency: "EUR",
    });
  });

  it("refuses a row spanning more than one day", () => {
    expect(() =>
      toCampaignInsightsRow({
        campaign_id: "1",
        account_currency: "USD",
        date_start: "2026-12-01",
        date_stop: "2026-12-07",
      }),
    ).toThrow(/not one day/);
  });

  it("keeps every overlapping action type, for the warehouse to count exactly one", () => {
    const rows = toCampaignActionsRows({
      campaign_id: "1",
      account_currency: "USD",
      actions: [
        { action_type: "purchase", value: "4" },
        { action_type: "omni_purchase", value: "5" },
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "4" },
      ],
      action_values: [{ action_type: "omni_purchase", value: "342.4" }],
      date_start: "2026-12-05",
    });
    expect(rows.map((r) => [r.actionType, r.conversions, r.conversionsValue])).toEqual([
      ["purchase", "4", "0"],
      ["omni_purchase", "5", "342.4"],
      ["offsite_conversion.fb_pixel_purchase", "4", "0"],
    ]);
  });

  it("adds standard events only the conversions array carries, never twice", () => {
    const rows = toCampaignActionsRows({
      campaign_id: "1",
      account_currency: "USD",
      actions: [{ action_type: "lead", value: "7" }],
      conversions: [
        { action_type: "schedule_total", value: "3" },
        { action_type: "lead", value: "99" },
      ],
      conversion_values: [{ action_type: "schedule_total", value: "0" }],
      date_start: "2026-12-05",
    });
    expect(rows.map((r) => [r.actionType, r.conversions])).toEqual([
      ["lead", "7"],
      ["schedule_total", "3"],
    ]);
  });

  it("refuses a type Meta reports twice in one array", () => {
    expect(() =>
      toCampaignActionsRows({
        campaign_id: "1",
        account_currency: "USD",
        actions: [
          { action_type: "lead", value: "1" },
          { action_type: "lead", value: "2" },
        ],
        date_start: "2026-12-05",
      }),
    ).toThrow(/twice/);
  });
});

describe("requests", () => {
  it("sends the token in a header and never in a URL, following pages by cursor", async () => {
    const server = watching(recordedHttp(all));
    const { rows } = await stream("campaign_insights_daily").read(context(server.http), {
      window,
      mode: "incremental",
      state: null,
    });
    expect(rows).toHaveLength(4);
    expect(server.seen).toHaveLength(2);
    for (const req of server.seen) {
      expect(req.url).not.toContain("demo-access-token");
      expect(req.headers.get("authorization")).toBe("Bearer demo-access-token");
    }
    expect(new URL(server.seen[1]?.url ?? "").searchParams.get("after")).toBe("QVFIUmRlbW9QYWdlMg");
  });

  it("adds appsecret_proof, a hash of the token, when the app has a secret", () => {
    const url = new URL(
      graphUrl({ accessToken: "demo-access-token", appSecret: "demo-app-secret" }, "me", {
        fields: "id",
      }),
    );
    expect(url.searchParams.get("appsecret_proof")).toBe(
      createHmac("sha256", "demo-app-secret").update("demo-access-token").digest("hex"),
    );
    expect(url.toString()).not.toContain("demo-access-token");
  });

  it("reads the actions stream with each type's count and value", async () => {
    const { rows } = await stream("campaign_actions_daily").read(context(recordedHttp(all)), {
      window,
      mode: "incremental",
      state: null,
    });
    expect(rows).toContainEqual({
      date: "2026-12-05",
      campaignId: "23800000000000001",
      actionType: "omni_purchase",
      conversions: "5",
      conversionsValue: "342.4",
      currency: "USD",
    });
    expect(rows).toContainEqual(
      expect.objectContaining({ actionType: "schedule_total", conversions: "3" }),
    );
  });
});

describe("usage", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("reads every budget Meta reports, as the highest share in each", () => {
    expect(
      readUsage(
        headers({
          "x-app-usage": JSON.stringify({ call_count: 12, total_cputime: 40, total_time: 31 }),
          "x-ad-account-usage": JSON.stringify({
            acc_id_util_pct: 9.5,
            reset_time_duration: 0,
            ads_api_access_tier: "standard_access",
          }),
          "x-business-use-case-usage": JSON.stringify({
            "1": [
              {
                type: "ads_insights",
                call_count: 88,
                total_cputime: 3,
                total_time: 4,
                estimated_time_to_regain_access: 7,
              },
            ],
          }),
        }),
      ),
    ).toEqual([
      { scope: "app", usedPercent: 40 },
      { scope: "account", usedPercent: 9.5 },
      { scope: "account", usedPercent: 88, regainSeconds: 420 },
    ]);
  });

  it("ignores a header it can't read rather than treating it as zero or full", () => {
    expect(readUsage(headers({ "x-app-usage": "not json" }))).toEqual([]);
  });

  it("caps a share Meta reports past 100", () => {
    expect(readUsage(headers({ "x-app-usage": '{"call_count":130}' }))[0]?.usedPercent).toBe(100);
  });

  it("stops before the next page once any budget reaches 85%, and reports it", async () => {
    const hot = JSON.stringify({ call_count: 86, total_cputime: 10, total_time: 10 });
    const server = watching(async (req) => {
      const res = await recordedHttp(all)(req);
      return new Response(await res.text(), {
        status: res.status,
        headers: { "x-app-usage": hot },
      });
    });
    const ctx = context(server.http);
    const error = await stream("campaign_insights_daily")
      .read(ctx, { window, mode: "incremental", state: null })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(server.seen).toHaveLength(1);
    expect(ctx.usage).toContainEqual({ scope: "app", usedPercent: 86 });
  });

  it("lets a read under the ceiling run to the end", async () => {
    const guard = new UsageGuard("act_1");
    guard.record([{ scope: "app", usedPercent: 84.9 }]);
    expect(() => guard.check()).not.toThrow();
  });

  it("keeps a hot budget closed for later reads, until Meta's regain time passes", () => {
    let now = Date.parse("2026-12-07T12:00:00Z");
    const clock = () => now;
    new UsageGuard("act_1", clock).record([
      { scope: "account", usedPercent: 91, regainSeconds: 120 },
    ]);
    // A new read on the same account, and the other stream, start with fresh guards.
    const later = new UsageGuard("act_1", clock);
    expect(() => later.check()).toThrow(RateLimitedError);
    // Another ad account's budget is its own.
    expect(() => new UsageGuard("act_2", clock).check()).not.toThrow();
    now += 121_000;
    expect(() => later.check()).not.toThrow();
  });

  it("closes every account when the app's budget is hot", () => {
    new UsageGuard("act_1").record([{ scope: "app", usedPercent: 99 }]);
    expect(() => new UsageGuard("act_2").check()).toThrow(RateLimitedError);
  });

  it("reads the Insights throttle header, per app and per account", () => {
    expect(
      readUsage(
        headers({
          "x-fb-ads-insights-throttle": JSON.stringify({
            app_id_util_pct: 12.5,
            acc_id_util_pct: 95,
            ads_api_access_tier: "standard_access",
          }),
        }),
      ),
    ).toEqual([
      { scope: "app", usedPercent: 12.5 },
      { scope: "account", usedPercent: 95 },
    ]);
  });

  it("counts only the Insights entries of the business use case header", () => {
    const usage = readUsage(
      headers({
        "x-business-use-case-usage": JSON.stringify({
          "1": [
            { type: "ads_management", call_count: 97, total_cputime: 1, total_time: 1 },
            { type: "ads_insights", call_count: 20, total_cputime: 3, total_time: 4 },
          ],
        }),
      }),
    );
    expect(usage).toEqual([{ scope: "account", usedPercent: 20 }]);
  });
});

describe("errors", () => {
  const regain = [{ scope: "account" as const, usedPercent: 100, regainSeconds: 7200 }];

  it("sorts Meta's error codes, whatever the HTTP status", () => {
    expect(metaError(400, graphFailure(190, "Error validating access token", 463))).toBeInstanceOf(
      ReauthRequiredError,
    );
    expect(metaError(403, graphFailure(4, "Application request limit reached"))).toBeInstanceOf(
      RateLimitedError,
    );
    expect(
      metaError(400, graphFailure(613, "Calls to this api have exceeded the rate limit")),
    ).toBeInstanceOf(RateLimitedError);
    expect(metaError(400, graphFailure(32, "Page request limit reached"))).toBeInstanceOf(
      RateLimitedError,
    );
    expect(metaError(400, graphFailure(100, "Object does not exist", 33))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(metaError(403, graphFailure(200, "Permissions error"))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(metaError(400, graphFailure(10, "Application does not have permission"))).toBeInstanceOf(
      PermanentError,
    );
    expect(metaError(400, graphFailure(100, "Invalid parameter"))).toBeInstanceOf(PermanentError);
    expect(metaError(500, graphFailure(2, "Service temporarily unavailable"))).toBeInstanceOf(
      TransientError,
    );
    expect(metaError(502, "<html>Bad gateway</html>")).toBeInstanceOf(TransientError);
  });

  it("moves to another login when the user's own limit is reached", () => {
    const error = metaError(400, graphFailure(17, "User request limit reached"));
    expect(error).toBeInstanceOf(QuotaExhaustedError);
    expect((error as QuotaExhaustedError).scope).toBe("login");
  });

  it("waits out a short ad account throttle and parks a long one", () => {
    const short = metaError(400, graphFailure(80004, "too many calls to this ad-account"), [
      { scope: "account", usedPercent: 100, regainSeconds: 300 },
    ]);
    expect(short).toBeInstanceOf(RateLimitedError);
    expect((short as RateLimitedError).retryAfterSeconds).toBe(300);
    const long = metaError(400, graphFailure(80000, "too many calls"), regain);
    expect(long).toBeInstanceOf(QuotaExhaustedError);
    expect((long as QuotaExhaustedError).scope).toBe("account");
  });

  it("parks an app block longer than the runner would wait, instead of retrying into it", () => {
    const blocked = metaError(400, graphFailure(4, "Application request limit reached"), [
      { scope: "app", usedPercent: 100, regainSeconds: 3600 },
    ]);
    expect(blocked).toBeInstanceOf(QuotaExhaustedError);
    expect((blocked as QuotaExhaustedError).resetsAt).toBeDefined();
  });

  it("asks for a reconnect when the token has lost ads_read for every account", () => {
    expect(
      metaError(
        403,
        graphFailure(200, "Ad account owner has NOT grant ads_management or ads_read permission"),
      ),
    ).toBeInstanceOf(ReauthRequiredError);
  });

  it("asks for a smaller page when Meta says the data is too much", () => {
    expect(
      metaError(
        500,
        graphFailure(
          1,
          "Please reduce the amount of data you're asking for, then retry your request",
        ),
      ),
    ).toBeInstanceOf(TooMuchDataError);
  });
});

describe("page halving and async reports", () => {
  const tooMuch = () =>
    new Response(
      graphFailure(
        1,
        "Please reduce the amount of data you're asking for, then retry your request",
      ),
      { status: 500 },
    );
  const params = { level: "campaign", fields: "campaign_id" };
  const row = {
    campaign_id: "1",
    account_currency: "USD",
    date_start: "2026-12-05",
    date_stop: "2026-12-05",
  };

  it("halves the page size until Meta accepts it", async () => {
    const limits: string[] = [];
    const http = async (req: Request) => {
      const limit = new URL(req.url).searchParams.get("limit") ?? "";
      limits.push(limit);
      return Number(limit) > 125 ? tooMuch() : Response.json({ data: [row] });
    };
    const rows = await readInsights(context(http), new UsageGuard("act_1"), "act_1", params);
    expect(rows).toEqual([row]);
    expect(limits).toEqual(["500", "250", "125"]);
  });

  it("runs the report as an async job when even the smallest page is too much", async () => {
    const calls: string[] = [];
    let polls = 0;
    const http = async (req: Request) => {
      const url = new URL(req.url);
      calls.push(`${req.method} ${url.pathname}`);
      if (url.pathname.endsWith("/act_1/insights")) {
        return req.method === "POST"
          ? Response.json({ report_run_id: "6000000000001" })
          : tooMuch();
      }
      if (url.pathname.endsWith("/6000000000001")) {
        polls += 1;
        // Meta can call a job completed before it reaches 100%: the read waits for both.
        return Response.json({
          id: "6000000000001",
          async_status: polls < 2 ? "Job Running" : "Job Completed",
          async_percent_completion: [40, 90, 100][polls - 1],
        });
      }
      return Response.json({ data: [row] });
    };
    const waits: number[] = [];
    const rows = await readInsights(
      context(http),
      new UsageGuard("act_1"),
      "act_1",
      params,
      async (ms) => {
        waits.push(ms);
      },
    );
    expect(rows).toEqual([row]);
    expect(calls.filter((c) => c === "GET /v26.0/act_1/insights")).toHaveLength(PAGE_SIZES.length);
    expect(calls.slice(PAGE_SIZES.length)).toEqual([
      "POST /v26.0/act_1/insights",
      "GET /v26.0/6000000000001",
      "GET /v26.0/6000000000001",
      "GET /v26.0/6000000000001",
      "GET /v26.0/6000000000001/insights",
    ]);
    expect(waits).toEqual([2000, 4000]);
  });

  it("on a retry, resumes the job still running instead of asking for every page again", async () => {
    const calls: string[] = [];
    let finished = false;
    const http = async (req: Request) => {
      const url = new URL(req.url);
      calls.push(`${req.method} ${url.pathname}`);
      if (url.pathname.endsWith("/act_1/insights")) {
        return req.method === "POST"
          ? Response.json({ report_run_id: "6000000000003" })
          : tooMuch();
      }
      if (url.pathname.endsWith("/6000000000003")) {
        return Response.json({
          id: "6000000000003",
          async_status: finished ? "Job Completed" : "Job Failed",
          async_percent_completion: finished ? 100 : 0,
        });
      }
      return Response.json({ data: [row] });
    };
    // A failed job is dropped, so the retry starts a new one, but without the page sizes again.
    await readInsights(context(http), new UsageGuard("act_1"), "act_1", params).catch(() => {});
    calls.length = 0;
    finished = true;
    await readInsights(context(http), new UsageGuard("act_1"), "act_1", params);
    expect(calls).toEqual([
      "POST /v26.0/act_1/insights",
      "GET /v26.0/6000000000003",
      "GET /v26.0/6000000000003/insights",
    ]);
  });

  it("fails the attempt, to be retried, when Meta's job fails", async () => {
    const http = async (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/act_1/insights")) {
        return req.method === "POST"
          ? Response.json({ report_run_id: "6000000000002" })
          : tooMuch();
      }
      return Response.json({ id: "6000000000002", async_status: "Job Failed" });
    };
    const error = await readInsights(context(http), new UsageGuard("act_1"), "act_1", params).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(TransientError);
  });
});

describe("logins and accounts", () => {
  const accountCtx = () => {
    const { logs, ...ctx } = testContext({
      config: null,
      credentials,
      http: recordedHttp(all),
    });
    return Object.assign(ctx, { logs });
  };

  it("lists the ad accounts the user reaches, as act_ ids under their business", async () => {
    const { accounts, rejected } = await discoverAccounts(connector, accountCtx());
    expect(rejected).toEqual([]);
    expect(accounts).toEqual([
      {
        id: "act_1234567890",
        name: "Demo Ad Account",
        timeZone: "America/Denver",
        currency: "USD",
        parentId: "1000000000001",
      },
      {
        id: "act_2345678901",
        name: "Meta ad account 2345678901",
        timeZone: "Europe/Berlin",
        currency: "EUR",
      },
    ]);
  });

  it("identifies the login by the Meta user id", async () => {
    expect(await loginIdentity(connector, accountCtx())).toBe("100000000000001");
  });

  it("check reports an ad account the user lost instead of throwing", async () => {
    const http = async () =>
      new Response(graphFailure(100, "Object does not exist", 33), { status: 400 });
    expect((await connector.check(context(http))).ok).toBe(false);
  });
});
