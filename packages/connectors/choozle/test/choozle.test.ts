import { createHmac } from "node:crypto";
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
import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetReports,
  addDecimals,
  amount,
  type CampaignReportRow,
  choozleError,
  connector,
  readReports,
  type ReportRow,
  signature,
  signIn,
  spans,
  timestamp,
  toCampaignActionsRows,
  toCampaignReportRows,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

beforeEach(() => forgetReports());

const all = recordings as Recording[];
const credentials = { email: "api+demo@example.com", apiKey: "demo-secret-key" };
const ACCOUNT = "4821";

function context(http: (req: Request) => Promise<Response>, accountId = ACCOUNT) {
  return testContext({ config: { accountId }, credentials, http });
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

/** Answers sign-in and accounts from the recordings, and reports with `reports`. */
function withReports(reports: (url: URL) => Response) {
  const recorded = recordedHttp(all);
  return async (req: Request) => {
    const url = new URL(req.url);
    return url.pathname === "/api/reports" ? reports(url) : recorded(req);
  };
}

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

const row = (fields: Record<string, unknown>): ReportRow => ({
  date: "2026-12-05",
  account_id: ACCOUNT,
  campaign_id: "9001",
  campaign_name: "Demo Display",
  ...fields,
});

describe("sign-in", () => {
  it("signs the email and timestamp with the key, as lowercase hex HMAC-SHA256", () => {
    const at = "2026-12-07T19:31:02+00:00";
    const expected = createHmac("sha256", "demo-secret-key")
      .update(`api+demo@example.com${at}`)
      .digest("hex");
    expect(signature("demo-secret-key", "api+demo@example.com", at)).toBe(expected);
    // A fixed vector, so the test doesn't only agree with itself.
    expect(expected).toBe("5002d40815e9e876f8ee09a6559c698d1706668b646624cb343f39ce1e9b8667");
  });

  it("writes the timestamp as ISO 8601 with an offset and no milliseconds", () => {
    expect(timestamp(new Date("2026-12-07T19:31:02.123Z"))).toBe("2026-12-07T19:31:02+00:00");
  });

  it("posts the email, timestamp and signature as a form, never the key", async () => {
    const { seen, http } = watching(recordedHttp(all));
    const now = () => new Date("2026-12-07T19:31:02Z");
    expect(await signIn(context(http), now)).toBe("demo-token");
    const req = seen[0] as Request;
    expect(req.method).toBe("POST");
    expect(req.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    const body = new URLSearchParams(await req.text());
    expect(body.get("email")).toBe("api+demo@example.com");
    expect(body.get("timestamp")).toBe("2026-12-07T19:31:02+00:00");
    expect(body.get("signature")).toBe(
      signature("demo-secret-key", "api+demo@example.com", "2026-12-07T19:31:02+00:00"),
    );
    expect(`${req.url}${body.toString()}`).not.toContain("demo-secret-key");
  });

  it("sends the token in a header named token", async () => {
    const { seen, http } = watching(recordedHttp(all));
    await connector.listAccounts?.(context(http));
    const accounts = seen.find((r) => r.url.endsWith("/api/accounts"));
    expect(accounts?.headers.get("token")).toBe("demo-token");
    expect(accounts?.url).not.toContain("demo-token");
  });

  it("asks for a new key when Choozle refuses the sign-in", async () => {
    const http = async () => Response.json({ error: "Request incomplete" }, { status: 401 });
    const error = await signIn(context(http)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect((error as Error).message).toContain("Request incomplete");
    expect((error as Error).message).not.toContain("demo-secret-key");
  });

  it("retries a sign-in Choozle fails on its side or answers without a token", async () => {
    await expect(signIn(context(async () => new Response("", { status: 502 })))).rejects.toThrow(
      TransientError,
    );
    await expect(signIn(context(async () => Response.json({})))).rejects.toThrow(TransientError);
  });

  it("asks for new credentials only on a 401, not on a rate limit or a changed API", async () => {
    const answer = (status: number) => async () =>
      Response.json({ error: "x" }, { status, headers: { "retry-after": "20" } });
    const limited = await signIn(context(answer(429))).catch((e: unknown) => e);
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(20);
    await expect(signIn(context(answer(404)))).rejects.toThrow(PermanentError);
    // A refused profile, not one account: new credentials.
    await expect(signIn(context(answer(403)))).rejects.toThrow(ReauthRequiredError);
    for (const status of [404, 429, 500]) {
      const error = await signIn(context(answer(status))).catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(ReauthRequiredError);
    }
  });

  it("sorts failed calls into SDK errors", () => {
    expect(choozleError(429, "", "30")).toBeInstanceOf(RateLimitedError);
    expect(choozleError(401, '{"error":"Unauthorized - Token is expired"}', null)).toBeInstanceOf(
      TransientError,
    );
    expect(choozleError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(choozleError(503, "", null)).toBeInstanceOf(TransientError);
    expect(choozleError(400, '{"error":"bad"}', null)).toBeInstanceOf(PermanentError);
    expect(choozleError(400, '{"error":"bad"}', null).message).toBe("Choozle 400: bad");
  });
});

describe("decimals", () => {
  it("reads numbers as the decimal they print as, exponents spelled out", () => {
    expect(amount(12.5, "x")).toBe("12.5");
    expect(amount(1e-7, "x")).toBe("0.0000001");
    expect(amount(1.5e21, "x")).toBe("1500000000000000000000");
    expect(amount("7.33", "x")).toBe("7.33");
    expect(amount(undefined, "x")).toBe("0");
    expect(() => amount(-1, "x")).toThrow("not an amount");
    expect(() => amount("abc", "x")).toThrow("not an amount");
    expect(() => amount(Number.NaN, "x")).toThrow("not an amount");
  });

  it("sums exactly, where floats would not", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(addDecimals(["0.1", "0.2"])).toBe("0.3");
    expect(addDecimals(["12.5", "7.33", "0.07"])).toBe("19.9");
    expect(addDecimals(["0", "0"])).toBe("0");
    expect(addDecimals([])).toBe("0");
    expect(addDecimals(["0.005", "1"])).toBe("1.005");
  });
});

describe("rows", () => {
  it("sums a campaign's ad groups per day", () => {
    const rows = toCampaignReportRows([
      row({ advertiser_cost: 0.1, impressions_won: 4000, clicks: 10, impressions_bid_on: 9000 }),
      row({ advertiser_cost: 0.2, impressions_won: "2500", clicks: 3, impressions_bid_on: 1000 }),
      row({ campaign_id: "9002", campaign_name: "Demo CTV", advertiser_cost: 5 }),
      row({ date: "2026-12-06", advertiser_cost: 1 }),
    ]);
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        campaignId: "9001",
        campaignName: "Demo Display",
        impressions: 6500,
        clicks: 13,
        spend: "0.3",
        currency: "USD",
        impressionsBidOn: 10000,
      },
      {
        date: "2026-12-05",
        campaignId: "9002",
        campaignName: "Demo CTV",
        impressions: 0,
        clicks: 0,
        spend: "5",
        currency: "USD",
        impressionsBidOn: 0,
      },
      {
        date: "2026-12-06",
        campaignId: "9001",
        campaignName: "Demo Display",
        impressions: 0,
        clicks: 0,
        spend: "1",
        currency: "USD",
        impressionsBidOn: 0,
      },
    ]);
  });

  it("never reads Choozle's ratios", () => {
    const [only] = toCampaignReportRows([row({ cpm: 3.125, ctr: 0.0025, win: 0.4, cpa: 4.1 })]);
    expect(Object.keys(only ?? {})).not.toContain("cpm");
    expect(Object.keys(only ?? {})).not.toContain("win");
  });

  it("refuses a fractional or negative count", () => {
    expect(() => toCampaignReportRows([row({ clicks: 1.5 })])).toThrow("not a count");
    expect(() => toCampaignReportRows([row({ impressions_won: -1 })])).toThrow("not a count");
  });

  it("keeps one action row per pixel and attribution, summed over ad groups, zeros dropped", () => {
    const rows = toCampaignActionsRows([
      row({
        conversions1_pc: 1,
        conversions1_pc_rev: 40,
        conversions2_pv: "2",
        conversions2_pv_rev: 15.5,
      }),
      row({ conversions2_pv: 1, conversions2_pv_rev: 0.1, conversions5_pv_rev: 0 }),
      row({ conversions3_pc: 0, conversions3_pc_rev: 0 }),
    ]);
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        campaignId: "9001",
        actionType: "pixel_1_post_click",
        conversions: "1",
        conversionsValue: "40",
        currency: "USD",
      },
      {
        date: "2026-12-05",
        campaignId: "9001",
        actionType: "pixel_2_post_view",
        conversions: "3",
        conversionsValue: "15.6",
        currency: "USD",
      },
    ]);
  });

  it("keeps revenue a pixel passed back with no count", () => {
    const [only] = toCampaignActionsRows([row({ conversions4_pv_rev: 9.99 })]);
    expect(only).toMatchObject({
      actionType: "pixel_4_post_view",
      conversions: "0",
      conversionsValue: "9.99",
    });
  });
});

describe("reading", () => {
  const window = { from: "2026-11-08", to: "2026-12-07" };

  it("cuts a window into spans of at most 31 days", () => {
    expect(spans({ from: "2026-01-01", to: "2026-03-05" })).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("asks for every campaign, archived included, in the account's spans", async () => {
    const { seen, http } = watching(recordedHttp(all));
    await readReports(context(http), "demo-token", ACCOUNT, window);
    const url = new URL(seen[0]?.url ?? "");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      account_id: ACCOUNT,
      date_start: "2026-11-08",
      date_end: "2026-12-07",
      campaign_status: "all",
    });
  });

  it("sums the recorded ad groups into campaign rows", async () => {
    const result = await stream("campaign_report_daily").read(context(recordedHttp(all)), {
      window,
      mode: "incremental",
      state: null,
    });
    const rows = result.rows as CampaignReportRow[];
    const display = rows.filter((r) => r.campaignId === "9001" && r.date === "2026-12-05");
    expect(display).toEqual([
      expect.objectContaining({ impressions: 6500, clicks: 13, spend: "19.83" }),
    ]);
    // A blank campaign name stays blank: the warehouse names it by its id.
    expect(rows.find((r) => r.campaignId === "9003")).toMatchObject({ campaignName: "" });
  });

  it("refuses an answer that isn't a list, rather than read it as no rows", async () => {
    const http = withReports(() => Response.json({ error: "something" }));
    await expect(
      stream("campaign_report_daily").read(context(http), {
        window,
        mode: "incremental",
        state: null,
      }),
    ).rejects.toThrow(PermanentError);
  });

  it("fails at once, without retrying, on a value it can't read", async () => {
    for (const bad of [{ advertiser_cost: -1 }, { clicks: 1.5 }, { campaign_id: null }]) {
      const http = withReports(() => Response.json([row(bad)]));
      await expect(
        stream("campaign_report_daily").read(context(http), {
          window,
          mode: "incremental",
          state: null,
        }),
      ).rejects.toThrow(PermanentError);
    }
  });

  it("refuses a row for another account", async () => {
    const http = withReports(() => Response.json([row({ account_id: "4822" })]));
    await expect(
      stream("campaign_report_daily").read(context(http), {
        window,
        mode: "incremental",
        state: null,
      }),
    ).rejects.toThrow("account 4822");
  });

  it("refuses a row outside the asked span", async () => {
    const http = withReports(() => Response.json([row({ date: "2026-10-01" })]));
    await expect(
      stream("campaign_actions_daily").read(context(http), {
        window,
        mode: "incremental",
        state: null,
      }),
    ).rejects.toThrow("2026-10-01");
  });

  it("refuses an account the login can't see before reading any report", async () => {
    const { seen, http } = watching(recordedHttp(all));
    await expect(
      stream("campaign_report_daily").read(context(http, "9999"), {
        window,
        mode: "incremental",
        state: null,
      }),
    ).rejects.toThrow(AccessDeniedError);
    expect(seen.some((r) => r.url.includes("/reports"))).toBe(false);
  });
});

describe("accounts", () => {
  it("lists every account the login sees, in US dollars and UTC", async () => {
    const { accounts } = await discoverAccounts(connector, context(recordedHttp(all)));
    expect(accounts).toEqual([
      { id: "4821", name: "Demo Account", timeZone: null, currency: "USD" },
      { id: "4822", name: "Demo Paused Account", timeZone: null, currency: "USD" },
    ]);
  });

  it("leaves out an account it can't read, rather than fail the login", async () => {
    const recorded = recordedHttp(all);
    const http = async (req: Request) =>
      new URL(req.url).pathname === "/api/accounts"
        ? Response.json({
            accounts: [{ id: "not-a-number" }, { id: "4821", name: "Demo Account" }],
          })
        : recorded(req);
    const { accounts } = await discoverAccounts(connector, context(http));
    expect(accounts.map((a) => a.id)).toEqual(["4821"]);
  });

  it("says the API changed, not that access was lost, when the account comes in a new shape", async () => {
    const recorded = recordedHttp(all);
    const http = async (req: Request) =>
      new URL(req.url).pathname === "/api/accounts"
        ? Response.json({ accounts: [{ id: "4821", name: { first: "Demo" } }] })
        : recorded(req);
    expect(await connector.check(context(http))).toEqual({
      ok: false,
      reason: "Choozle listed account 4821 in an unknown shape",
    });
  });

  it("keys the login by the API profile's email", async () => {
    const ctx = testContext({
      config: { accountId: ACCOUNT },
      credentials: { email: " API+Demo@Example.com ", apiKey: "demo-secret-key" },
      http: recordedHttp(all),
    });
    expect(await loginIdentity(connector, ctx)).toBe("api+demo@example.com");
  });

  it("fails its check, without throwing, when the key is refused or the account is out of reach", async () => {
    const refused = async () => Response.json({ error: "Request incomplete" }, { status: 401 });
    expect(await connector.check(context(refused))).toMatchObject({ ok: false });
    expect(await connector.check(context(recordedHttp(all), "9999"))).toEqual({
      ok: false,
      reason: "This Choozle login can't see account 9999",
    });
  });

  it("reads both streams in UTC, 30 days back", () => {
    for (const s of connector.streams) {
      expect(s.timeZone).toBe("utc");
      expect(s.restatementWindowDays).toBe(30);
    }
  });
});
