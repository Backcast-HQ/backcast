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
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetLoginCustomerIds, PermissionDeniedError } from "../src/client.ts";
import {
  ACCESS_LEVELS_URL,
  buildGaql,
  CloudProjectNotApprovedError,
  connector,
  googleAdsError,
  responsePath,
  toCampaignRow,
  toConversionActionRow,
  toDecimal,
  type Config,
} from "../src/index.ts";
import errors from "./fixtures/errors.json";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const window = { from: "2026-11-08", to: "2026-12-07" };
const all = recordings as BodyRecording[];

function context(config: Config, http: (req: Request) => Promise<Response>) {
  return testContext({ config, credentials, http, accountTimeZone: "America/Chicago" });
}

function stream(name: string) {
  const found = connector.streams.find((s) => s.name === name);
  if (!found) throw new Error(`no stream ${name}`);
  return found;
}

const failing = (name: keyof typeof errors) => errors[name];

beforeEach(() => forgetLoginCustomerIds());

describe("GAQL", () => {
  it("always selects the date first and filters to the window", () => {
    expect(
      buildGaql({
        resource: "campaign",
        fields: ["campaign.id", "segments.date", "metrics.clicks"],
        window,
      }),
    ).toBe(
      "SELECT segments.date, campaign.id, metrics.clicks FROM campaign " +
        "WHERE segments.date BETWEEN '2026-11-08' AND '2026-12-07'",
    );
  });

  it("refuses anything that isn't a field, resource or date before it reaches the query", () => {
    expect(() => buildGaql({ resource: "campaign", fields: ["campaign.id'--"], window })).toThrow();
    expect(() =>
      buildGaql({
        resource: "campaign",
        fields: ["campaign.id"],
        window: { from: "2026-11-08' OR '1'='1", to: "2026-12-07" },
      }),
    ).toThrow();
  });

  it("reads snake_case selectors back from camelCase responses", () => {
    expect(responsePath("metrics.all_conversions_value")).toEqual([
      "metrics",
      "allConversionsValue",
    ]);
    expect(responsePath("segments.conversion_action_category")).toEqual([
      "segments",
      "conversionActionCategory",
    ]);
  });
});

describe("rows", () => {
  it("keeps micros as digits and doubles as exact decimals", () => {
    const row = toCampaignRow({
      campaign: { id: "1", name: "Demo Campaign 1" },
      metrics: { costMicros: "18750000", conversions: 1.333333, conversionsValue: 0.1 },
      customer: { currencyCode: "EUR" },
      segments: { date: "2026-12-05" },
    });
    expect(row).toMatchObject({
      costMicros: "18750000",
      conversions: "1.333333",
      conversionsValue: "0.1",
      impressions: 0,
      clicks: 0,
      currency: "EUR",
    });
  });

  it("reads fields Google left out at their default as zero", () => {
    const row = toCampaignRow({
      campaign: { id: "3", name: "Demo Campaign 3" },
      metrics: { impressions: "57" },
      customer: { currencyCode: "USD" },
      segments: { date: "2026-12-06" },
    });
    expect(row).toMatchObject({ costMicros: "0", conversions: "0", clicks: 0, impressions: 57 });
    expect(row.campaignStatus).toBeUndefined();
  });

  it("writes tiny and huge doubles without an exponent", () => {
    expect(toDecimal(1e-7)).toBe("0.0000001");
    expect(toDecimal(2.5e21)).toBe("2500000000000000000000");
    expect(toDecimal(3)).toBe("3");
  });

  it("keeps all and primary conversions apart per action", () => {
    const row = toConversionActionRow({
      campaign: { id: "1" },
      metrics: { allConversions: 12, allConversionsValue: 0 },
      customer: { currencyCode: "USD" },
      segments: {
        date: "2026-12-05",
        conversionAction: "customers/1234567890/conversionActions/2",
        conversionActionName: "Demo add to cart",
        conversionActionCategory: "ADD_TO_CART",
      },
    });
    expect(row).toMatchObject({
      conversions: "12",
      conversionsValue: "0",
      primaryConversions: "0",
      primaryConversionsValue: "0",
      conversionActionCategory: "ADD_TO_CART",
    });
  });

  it("rejects a row with no currency rather than landing it", () => {
    expect(() =>
      toCampaignRow({ campaign: { id: "1", name: "x" }, segments: { date: "2026-12-05" } }),
    ).toThrow();
  });
});

describe("streams", () => {
  it("reads campaign totals across searchStream batches", async () => {
    const { http, requests } = replay(all);
    const { rows } = await stream("campaign_performance_daily").read(
      context({ customerId: "1234567890" }, http),
      {
        window,
        mode: "incremental",
        state: null,
      },
    );
    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatchObject({
      campaignId: "20000000002",
      channelType: "PERFORMANCE_MAX",
      costMicros: "9990000",
      conversions: "1.333333",
    });
    const headers = requests[0]?.headers;
    expect(headers?.get("authorization")).toBe("Bearer demo-access-token");
    expect(headers?.get("login-customer-id")).toBe("1234567890");
    expect(requests[0]?.url).not.toContain("demo-access-token");
  });

  it("never sends a developer token, even from a login saved with one (Google retired them)", async () => {
    // A login saved before 2026-09-09 can still hold one in its sealed credentials.
    const saved = { ...credentials, developerToken: "demo-retired-developer-token" };
    const parsed = connector.credentialsSchema.parse(saved);
    expect(parsed).toEqual(credentials);
    expect(JSON.stringify(parsed)).not.toContain("demo-retired-developer-token");

    const requests: Request[] = [];
    const { http } = replay(all);
    const record = (req: Request) => {
      requests.push(req);
      return http(req);
    };
    // As stored, unparsed, too: the header is never built from it.
    for (const creds of [saved, parsed]) {
      await stream("campaign_performance_daily").read(
        testContext({
          config: { customerId: "1234567890" },
          credentials: creds,
          http: record,
          accountTimeZone: "America/Chicago",
        }),
        { window, mode: "incremental", state: null },
      );
    }
    await discoverAccounts(
      connector,
      testContext({ config: null, credentials: saved, http: record }),
    );
    expect(requests.length).toBeGreaterThan(2);
    for (const r of requests) {
      expect(r.headers.has("developer-token")).toBe(false);
      expect([...r.headers.values()].join(" ")).not.toContain("demo-retired-developer-token");
    }
  });

  it("primary conversions per action add up to the campaign's conversions", async () => {
    const ctx = context({ customerId: "1234567890" }, replay(all).http);
    const req = { window, mode: "incremental" as const, state: null };
    const campaigns = (await stream("campaign_performance_daily").read(ctx, req)).rows;
    const actions = (await stream("conversion_action_daily").read(ctx, req)).rows;
    for (const c of campaigns as unknown as {
      date: string;
      campaignId: string;
      conversions: string;
    }[]) {
      const primary = (
        actions as unknown as { date: string; campaignId: string; primaryConversions: string }[]
      )
        .filter((a) => a.date === c.date && a.campaignId === c.campaignId)
        .reduce((sum, a) => sum + Number(a.primaryConversions), 0);
      expect(primary).toBeCloseTo(Number(c.conversions), 9);
    }
  });
});

describe("login customer id", () => {
  const read = (config: Config, http: (req: Request) => Promise<Response>) =>
    stream("campaign_performance_daily").read(context(config, http), {
      window,
      mode: "incremental",
      state: null,
    });

  /** The account refuses itself as the login; the manager 9876543210 opens it. */
  function throughManager(): ReturnType<typeof replay> {
    const denied = failing("userPermissionDenied");
    const base = replay(all);
    const requests: ReturnType<typeof replay>["requests"] = base.requests;
    const http = async (req: Request) => {
      const login = req.headers.get("login-customer-id");
      if (req.url.endsWith(":searchStream") && login !== "9876543210") {
        requests.push({
          method: req.method,
          url: req.url,
          body: await req.text(),
          headers: req.headers,
        });
        return new Response(JSON.stringify(denied.body), { status: denied.status });
      }
      return base.http(req);
    };
    return { http, requests };
  }

  it("falls back through the managers the login can reach, and remembers the one that works", async () => {
    const server = throughManager();
    const { rows } = await read({ customerId: "1234567890" }, server.http);
    expect(rows.length).toBeGreaterThan(0);
    const logins = server.requests
      .filter((r) => r.url.endsWith(":searchStream"))
      .map((r) => r.headers.get("login-customer-id"));
    expect(logins).toEqual(["1234567890", "9876543210"]);

    server.requests.length = 0;
    await read({ customerId: "1234567890" }, server.http);
    expect(server.requests.map((r) => r.headers.get("login-customer-id"))).toEqual(["9876543210"]);
  });

  it("uses a configured manager without trying the account first", async () => {
    const server = throughManager();
    await read({ customerId: "1234567890", loginCustomerId: "9876543210" }, server.http);
    expect(server.requests.map((r) => r.headers.get("login-customer-id"))).toEqual(["9876543210"]);
  });

  it("says access is denied, not reauth, when no manager opens the account", async () => {
    const denied = failing("userPermissionDenied");
    const http = async (req: Request) =>
      req.url.endsWith("listAccessibleCustomers")
        ? Response.json({ resourceNames: ["customers/9876543210"] })
        : new Response(JSON.stringify(denied.body), { status: denied.status });
    const error = await read({ customerId: "1234567890" }, http).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccessDeniedError);
    expect(error).not.toBeInstanceOf(ReauthRequiredError);
  });

  it("goes past a candidate that is itself canceled to a manager that works", async () => {
    const denied = failing("userPermissionDenied");
    const canceled = failing("customerNotEnabled");
    const base = replay(all);
    const tried: (string | null)[] = [];
    const http = async (req: Request) => {
      if (req.url.endsWith("listAccessibleCustomers")) {
        return Response.json({ resourceNames: ["customers/5550000000", "customers/9876543210"] });
      }
      const login = req.headers.get("login-customer-id");
      tried.push(login);
      if (login === "1234567890") {
        return new Response(JSON.stringify(denied.body), { status: denied.status });
      }
      if (login === "5550000000") {
        return new Response(JSON.stringify(canceled.body), { status: canceled.status });
      }
      return base.http(req);
    };
    const { rows } = await read({ customerId: "1234567890" }, http);
    expect(rows.length).toBeGreaterThan(0);
    expect(tried).toEqual(["1234567890", "5550000000", "9876543210"]);
  });

  it("forgets a remembered manager that stops working, whatever Google's code", async () => {
    const server = throughManager();
    await read({ customerId: "1234567890" }, server.http);
    // The manager is unlinked; Google now refuses it with another authorization code.
    const refused = failing("actionNotPermitted");
    const tried: (string | null)[] = [];
    const http = async (req: Request) => {
      if (req.url.endsWith("listAccessibleCustomers")) {
        return Response.json({ resourceNames: ["customers/9876543210"] });
      }
      const login = req.headers.get("login-customer-id");
      tried.push(login);
      if (login === "9876543210") {
        return new Response(JSON.stringify(refused.body), { status: refused.status });
      }
      return replay(all).http(req);
    };
    await read({ customerId: "1234567890" }, http);
    expect(tried).toEqual(["9876543210", "1234567890"]);
  });

  it("stops at a Test-only Cloud project instead of walking the managers", async () => {
    const refused = failing("cloudProjectNotApproved");
    const tried: string[] = [];
    const http = async (req: Request) => {
      tried.push(req.url);
      return new Response(JSON.stringify(refused.body), { status: refused.status });
    };
    const error = await read({ customerId: "1234567890" }, http).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CloudProjectNotApprovedError);
    expect(tried).toHaveLength(1);
    // check says why, in words a person can act on.
    const result = await connector.check(context({ customerId: "1234567890" }, http));
    expect(result).toEqual({ ok: false, reason: (error as Error).message });
  });

  it("check reports an account the login can't reach instead of throwing", async () => {
    const denied = failing("customerNotEnabled");
    const http = async () => new Response(JSON.stringify(denied.body), { status: denied.status });
    const result = await connector.check(context({ customerId: "1234567890" }, http));
    expect(result.ok).toBe(false);
  });
});

describe("errors", () => {
  const classify = (name: keyof typeof errors) => {
    const e = failing(name);
    return googleAdsError(e.status, JSON.stringify(e.body), () =>
      Date.parse("2026-12-07T00:00:00Z"),
    );
  };

  it("sorts Google's failures into the SDK's errors", () => {
    expect(classify("userPermissionDenied")).toBeInstanceOf(PermissionDeniedError);
    expect(classify("customerNotEnabled")).toBeInstanceOf(PermanentError);
    expect(classify("unauthenticated")).toBeInstanceOf(ReauthRequiredError);
    expect(classify("tokenRevoked")).toBeInstanceOf(ReauthRequiredError);
    expect(classify("invalidQuery")).toBeInstanceOf(PermanentError);
    expect(classify("unavailable")).toBeInstanceOf(TransientError);
    expect(classify("actionNotPermitted")).toBeInstanceOf(AccessDeniedError);
    // The API switched off on the OAuth client's project: no login would fix it.
    expect(classify("apiDisabled")).toBeInstanceOf(PermanentError);
  });

  it("treats an exhausted quota with no retry delay as spent, not a burst", () => {
    const spent = classify("dailyQuotaNoDelay");
    expect(spent).toBeInstanceOf(QuotaExhaustedError);
    expect((spent as QuotaExhaustedError).scope).toBe("account");
  });

  it("waits out a burst limit, and parks a spent daily quota until it refills", () => {
    const burst = classify("rateLimited");
    expect(burst).toBeInstanceOf(RateLimitedError);
    expect((burst as RateLimitedError).retryAfterSeconds).toBe(30);

    const daily = classify("dailyQuotaSpent");
    expect(daily).toBeInstanceOf(QuotaExhaustedError);
    expect((daily as QuotaExhaustedError).scope).toBe("account");
    expect((daily as QuotaExhaustedError).resetsAt).toBe("2026-12-07T10:00:00.000Z");
  });

  it("says a Test-only Cloud project needs Explorer, Basic or Standard access, and links the levels", () => {
    const error = classify("cloudProjectNotApproved");
    expect(error).toBeInstanceOf(CloudProjectNotApprovedError);
    // Permanent: no login, manager or retry fixes it. Not an access refusal, which would send
    // asAccount looking for a manager.
    expect(error).toBeInstanceOf(PermanentError);
    expect(error).not.toBeInstanceOf(AccessDeniedError);
    expect(error.message).toMatch(/Google Cloud project/);
    expect(error.message).toMatch(/Explorer, Basic or Standard access/);
    expect(error.message).toContain(ACCESS_LEVELS_URL);
    expect(ACCESS_LEVELS_URL).toBe(
      "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
    );
  });

  it("names Google's error code in the message", () => {
    expect(classify("invalidQuery").message).toContain(
      "queryError.PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE",
    );
  });
});

describe("logins and accounts", () => {
  const accountCtx = (http: (req: Request) => Promise<Response>) => {
    const { logs, ...ctx } = testContext({ config: null, credentials, http });
    return Object.assign(ctx, { logs });
  };

  it("lists every client account under the login, without managers", async () => {
    const { accounts, rejected } = await discoverAccounts(connector, accountCtx(replay(all).http));
    expect(rejected).toEqual([]);
    expect(accounts).toEqual([
      {
        id: "1234567890",
        name: "Demo Account",
        timeZone: "America/Chicago",
        currency: "USD",
        parentId: "9876543210",
      },
      {
        id: "5556667778",
        name: "Google Ads 5556667778",
        timeZone: "Europe/London",
        currency: "GBP",
        parentId: "9876543210",
      },
      {
        id: "1112223334",
        name: "Demo Direct Account",
        timeZone: "America/Los_Angeles",
        currency: "CAD",
      },
    ]);
  });

  it("skips a customer it can't query and keeps the rest", async () => {
    const denied = failing("customerNotEnabled");
    const base = replay(all);
    const http = (req: Request) =>
      req.url.includes("/customers/9876543210/")
        ? Promise.resolve(new Response(JSON.stringify(denied.body), { status: denied.status }))
        : base.http(req);
    const { accounts } = await discoverAccounts(connector, accountCtx(http));
    expect(accounts.map((a) => a.id)).toEqual(["1112223334"]);
  });

  it("fails discovery on a Test-only Cloud project rather than skip every customer", async () => {
    const refused = failing("cloudProjectNotApproved");
    const base = replay(all);
    const http = (req: Request) =>
      req.url.endsWith(":search")
        ? Promise.resolve(new Response(JSON.stringify(refused.body), { status: refused.status }))
        : base.http(req);
    await expect(discoverAccounts(connector, accountCtx(http))).rejects.toBeInstanceOf(
      CloudProjectNotApprovedError,
    );
  });

  it("identifies the login by its Google account id", async () => {
    expect(await loginIdentity(connector, accountCtx(replay(all).http))).toBe(
      "100000000000000000001",
    );
  });

  it("refreshes the access token and keeps the refresh token", async () => {
    const server = replay(all);
    const refresh = connector.refresh;
    if (!refresh) throw new Error("google-ads must refresh");
    const result = await refresh({
      loginId: "login_test",
      credentials,
      http: server.http,
      log: () => {},
      signal: new AbortController().signal,
    });
    expect(result.credentials).toEqual({ ...credentials, accessToken: "demo-access-token-new" });
    expect(result.expiresAt).not.toBeNull();
    expect(server.requests[0]?.body).toContain("refresh_token=demo-refresh-token");
  });

  it("asks for a reconnect only when Google refuses the refresh token itself", async () => {
    const refresh = connector.refresh;
    if (!refresh) throw new Error("google-ads must refresh");
    const answer = (name: "invalidGrant" | "invalidClient") => async () =>
      new Response(JSON.stringify(failing(name).body), { status: failing(name).status });
    const run = (http: () => Promise<Response>) =>
      refresh({
        loginId: "login_test",
        credentials,
        http,
        log: () => {},
        signal: new AbortController().signal,
      }).catch((e: unknown) => e);
    expect(await run(answer("invalidGrant"))).toBeInstanceOf(ReauthRequiredError);
    expect(await run(answer("invalidClient"))).toBeInstanceOf(PermanentError);
    const busy = await run(
      async () => new Response("{}", { status: 429, headers: { "retry-after": "7" } }),
    );
    expect(busy).toBeInstanceOf(RateLimitedError);
    expect((busy as RateLimitedError).retryAfterSeconds).toBe(7);
    expect(await run(async () => new Response("", { status: 408 }))).toBeInstanceOf(TransientError);
  });
});
