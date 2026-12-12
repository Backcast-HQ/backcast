import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { type Recording, recordedHttp, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  apiUrl,
  connector,
  readReport,
  spans,
  tiktokError,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const all = recordings as Recording[];
const credentials = {
  accessToken: "demo-access-token",
  appId: "demo-app-id",
  appSecret: "demo-app-secret",
};
const ADVERTISER = "7000000000000000001";

function context(http: (req: Request) => Promise<Response>) {
  return testContext({
    config: { advertiserId: ADVERTISER },
    credentials,
    http,
    accountTimeZone: "America/Denver",
  });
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

const envelope = (code: number, message = "", data: unknown = {}) =>
  new Response(JSON.stringify({ code, message, request_id: "demo", data }));

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

const record = (metrics: Record<string, string>) => ({
  dimensions: { campaign_id: "1800000000000000001", stat_time_day: "2026-12-05 00:00:00" },
  metrics,
});

describe("rows", () => {
  it("keeps spend exact, counts whole, and the day in the advertiser's zone", () => {
    const row = toCampaignReportRow(
      record({
        campaign_name: "Demo Campaign 1",
        objective_type: "CONVERSIONS",
        impressions: "5120",
        clicks: "143",
        spend: "87.425",
        likes: "4",
      }),
      "USD",
    );
    expect(row).toMatchObject({
      date: "2026-12-05",
      campaignId: "1800000000000000001",
      campaignName: "Demo Campaign 1",
      objective: "CONVERSIONS",
      impressions: 5120,
      clicks: 143,
      spend: "87.425",
      currency: "USD",
      likes: 4,
      // Missing metrics are no activity, not an error.
      comments: 0,
    });
  });

  it("reads TikTok's '-' as no name, no objective and no activity", () => {
    const row = toCampaignReportRow(
      record({ campaign_name: "-", objective_type: "-", impressions: "-", spend: "-" }),
      "EUR",
    );
    expect(row.campaignName).toBe("");
    expect(row).not.toHaveProperty("objective");
    expect(row.impressions).toBe(0);
    expect(row.spend).toBe("0");
  });

  it("refuses a count that isn't whole, and an amount that isn't a decimal", () => {
    expect(() => toCampaignReportRow(record({ clicks: "1.5" }), "USD")).toThrow(/not a count/);
    expect(() => toCampaignReportRow(record({ spend: "1e3" }), "USD")).toThrow(/not a decimal/);
  });

  it("refuses a campaign id sent as a number: a 19-digit one would have lost digits", () => {
    expect(() =>
      toCampaignReportRow(
        { dimensions: { campaign_id: 180000000000000, stat_time_day: "2026-12-05" } },
        "USD",
      ),
    ).toThrow();
  });

  it("makes one action row per conversion type with any count or value", () => {
    const rows = toCampaignActionsRows(
      record({
        complete_payment: "3",
        total_complete_payment_rate: "120.50",
        conversion: "5",
      }),
      "USD",
    );
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        campaignId: "1800000000000000001",
        actionType: "complete_payment",
        conversions: "3",
        conversionsValue: "120.50",
        currency: "USD",
      },
      {
        date: "2026-12-05",
        campaignId: "1800000000000000001",
        actionType: "conversion",
        conversions: "5",
        conversionsValue: "0",
        currency: "USD",
      },
    ]);
  });

  it("writes no action row for a type with neither count nor value", () => {
    expect(
      toCampaignActionsRows(
        record({ complete_payment: "0", total_complete_payment_rate: "0.00", conversion: "-" }),
        "USD",
      ),
    ).toEqual([]);
  });
});

describe("requests", () => {
  it("sends arrays as JSON and the token only in the Access-Token header", async () => {
    expect(apiUrl("/advertiser/info/", { advertiser_ids: ["1"] })).toBe(
      "https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=%5B%221%22%5D",
    );
    const w = watching(recordedHttp(all));
    await connector.check(context(w.http));
    const [req] = w.seen;
    expect(req?.headers.get("access-token")).toBe("demo-access-token");
    expect(req?.headers.get("authorization")).toBeNull();
    expect(req?.url).not.toContain("demo-access-token");
  });

  it("cuts a long window into spans of at most 30 days", () => {
    expect(spans({ from: "2026-01-01", to: "2026-03-01" })).toEqual([
      { from: "2026-01-01", to: "2026-01-30" },
      { from: "2026-01-31", to: "2026-03-01" },
    ]);
    expect(spans({ from: "2026-12-07", to: "2026-12-07" })).toEqual([
      { from: "2026-12-07", to: "2026-12-07" },
    ]);
  });

  it("follows every page of a report", async () => {
    const w = watching(recordedHttp(all));
    const records = await readReport(
      context(w.http),
      ADVERTISER,
      {
        from: "2026-11-10",
        to: "2026-12-07",
      },
      [
        "campaign_name",
        "objective_type",
        "impressions",
        "clicks",
        "spend",
        "video_play_actions",
        "video_watched_2s",
        "video_watched_6s",
        "video_views_p25",
        "video_views_p50",
        "video_views_p75",
        "video_views_p100",
        "likes",
        "comments",
        "shares",
        "follows",
      ],
    );
    expect(w.seen.map((r) => new URL(r.url).searchParams.get("page"))).toEqual(["1", "2"]);
    expect(records).toHaveLength(6);
  });

  it("reads campaign rows in the advertiser's currency", async () => {
    const ctx = context(recordedHttp(all));
    const { rows } = await stream("campaign_report_daily").read(ctx, {
      window: { from: "2026-11-10", to: "2026-12-07" },
      mode: "incremental",
      state: null,
    });
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => (r as unknown as { currency: string }).currency === "USD")).toBe(true);
  });
});

describe("errors", () => {
  it("sorts TikTok's codes", () => {
    expect(tiktokError(40100, "too many")).toBeInstanceOf(RateLimitedError);
    expect(tiktokError(40105, "revoked")).toBeInstanceOf(ReauthRequiredError);
    expect(tiktokError(40102, "expired")).toBeInstanceOf(ReauthRequiredError);
    expect(tiktokError(40001, "no permission")).toBeInstanceOf(AccessDeniedError);
    expect(tiktokError(40200, "task")).toBeInstanceOf(TransientError);
    expect(tiktokError(51000, "busy")).toBeInstanceOf(TransientError);
    expect(tiktokError(40002, "bad field")).toBeInstanceOf(PermanentError);
  });

  it("throws on a code in a 200, never reading it as an empty page", async () => {
    const ctx = context(async () => envelope(40100, "Too many requests"));
    await expect(
      readReport(ctx, ADVERTISER, { from: "2026-12-01", to: "2026-12-07" }, ["spend"]),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("treats a body that isn't TikTok's envelope as transient", async () => {
    const ctx = context(async () => new Response("<html>busy</html>"));
    await expect(connector.describeAccount?.(ctx)).rejects.toBeInstanceOf(TransientError);
  });

  it("fails the check, saying why, when the token can't see the advertiser", async () => {
    const empty = context(async () => envelope(0, "OK", { list: [] }));
    expect(await connector.check(empty)).toEqual({
      ok: false,
      reason: `TikTok advertiser ${ADVERTISER} isn't reachable`,
    });
    const revoked = context(async () => envelope(40105, "Access token is invalid"));
    expect(await connector.check(revoked)).toMatchObject({ ok: false });
  });

  it("refuses an advertiser with no ISO currency rather than guess one", async () => {
    const ctx = context(async () =>
      envelope(0, "OK", {
        list: [{ advertiser_id: ADVERTISER, name: "Demo", currency: "", timezone: "UTC" }],
        page_info: { total_page: 1 },
      }),
    );
    await expect(
      stream("campaign_report_daily").read(ctx, {
        window: { from: "2026-12-01", to: "2026-12-07" },
        mode: "incremental",
        state: null,
      }),
    ).rejects.toBeInstanceOf(PermanentError);
  });
});

describe("accounts", () => {
  it("lists every advertiser the token reaches, with its zone and currency", async () => {
    const found = await discoverAccounts(connector, context(recordedHttp(all)));
    expect(found).toEqual({
      accounts: [
        {
          id: ADVERTISER,
          name: "Demo Advertiser",
          timeZone: "America/Denver",
          currency: "USD",
        },
      ],
      rejected: [],
    });
  });

  it("names an advertiser advertiser/info leaves out from the list, with no zone", async () => {
    const ctx = context(async (req) =>
      new URL(req.url).pathname.endsWith("/oauth2/advertiser/get/")
        ? envelope(0, "OK", { list: [{ advertiser_id: "42", advertiser_name: "Listed only" }] })
        : envelope(0, "OK", { list: [] }),
    );
    expect(await connector.listAccounts?.(ctx)).toEqual([
      { id: "42", name: "Listed only", timeZone: null, currency: null },
    ]);
  });

  it("refuses an advertiser id that came as a number too big to be exact", async () => {
    // As TikTok would send it: a bare 19-digit number, which JSON.parse can't hold exactly.
    const ctx = context(
      async () =>
        new Response(
          '{"code":0,"message":"OK","data":{"list":[{"advertiser_id":7000000000000000001}]}}',
        ),
    );
    await expect(connector.listAccounts?.(ctx)).rejects.toThrow();
    const small = context(async (req) =>
      new URL(req.url).pathname.endsWith("/oauth2/advertiser/get/")
        ? envelope(0, "OK", { list: [{ advertiser_id: 42, advertiser_name: "Small" }] })
        : envelope(0, "OK", { list: [] }),
    );
    expect(await connector.listAccounts?.(small)).toEqual([
      { id: "42", name: "Small", timeZone: null, currency: null },
    ]);
  });

  it("keys a login by the TikTok user", async () => {
    expect(await loginIdentity(connector, context(recordedHttp(all)))).toBe("7100000000000000001");
  });

  it("falls back to the GMT offset zone when the named one isn't IANA", async () => {
    const ctx = context(async () =>
      envelope(0, "OK", {
        list: [
          {
            advertiser_id: ADVERTISER,
            name: "Demo",
            currency: "JPY",
            timezone: "Etc/GMT-9",
            display_timezone: "Japan Standard Time",
          },
        ],
      }),
    );
    expect(await connector.describeAccount?.(ctx)).toMatchObject({
      timeZone: "Etc/GMT-9",
      currency: "JPY",
    });
  });
});
