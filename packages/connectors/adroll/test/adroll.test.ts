import {
  AccessDeniedError,
  type CredentialStore,
  freshCredentials,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  type StoredCredentials,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  adrollError,
  configSchema,
  connector,
  type Credentials,
  dayRecords,
  decimalCount,
  exactAmount,
  FOR_USER_QUERY,
  metricsVariables,
  refreshAccessToken,
  spans,
  toCampaignActionsRows,
  toCampaignReportRow,
  TOKEN_URL,
  wholeCount,
} from "../src/index.ts";

const creds: Credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const signal = new AbortController().signal;

describe("amounts and counts", () => {
  it("keeps amounts exact, from strings or plain numbers, and refuses an exponent", () => {
    expect(exactAmount("27.16", "cost")).toBe("27.16");
    expect(exactAmount(27.16, "cost")).toBe("27.16");
    expect(exactAmount(undefined, "cost")).toBe("0");
    expect(() => exactAmount(1e21, "cost")).toThrow(/out of range/);
    expect(() => exactAmount("1,200.00", "cost")).toThrow(/not an amount/);
  });

  it("takes whole counts only, written plain or as a Decimal with zero cents", () => {
    expect(wholeCount("2200", "impressions")).toBe(2200);
    expect(wholeCount("22.0", "clicks")).toBe(22);
    expect(wholeCount(22, "clicks")).toBe(22);
    expect(wholeCount(null, "clicks")).toBe(0);
    expect(() => wholeCount("2.5", "clicks")).toThrow(/not a count/);
    expect(() => wholeCount(-1, "clicks")).toThrow(/not a count/);
    expect(decimalCount("3", "clickThroughs")).toBe("3");
    expect(() => decimalCount("-3", "clickThroughs")).toThrow(/not a count/);
  });
});

describe("metrics requests", () => {
  it("cuts a window into spans of at most 31 days", () => {
    expect(spans({ from: "2026-01-01", to: "2026-03-05" })).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("asks for the day after a span's last, since AdRoll leaves the end day out", () => {
    expect(metricsVariables(["C1", "C2"], { from: "2026-11-01", to: "2026-11-30" }, "EUR")).toEqual(
      { eids: ["C1", "C2"], start: "2026-11-01", end: "2026-12-01", currency: "EUR" },
    );
  });

  it("reads each campaign's days inside the span, and refuses a day it can't read", () => {
    const span = { from: "2026-11-10", to: "2026-11-11" };
    const data = (byDate: unknown[]) => ({
      campaign: { byEIDs: [null, { eid: "C1", metrics: { byDate } }] },
    });
    expect(
      dayRecords(
        data([
          { date: "2026-11-09", clicks: 1 },
          { date: "2026-11-10T00:00:00", clicks: 4 },
          { date: "2026-11-12", clicks: 1 },
        ]),
        span,
      ),
    ).toEqual([
      { campaignId: "C1", date: "2026-11-10", metrics: { date: "2026-11-10T00:00:00", clicks: 4 } },
    ]);
    expect(dayRecords({}, span)).toEqual([]);
    expect(() => dayRecords(data([{ date: "Nov 10" }]), span)).toThrow(/day/);
  });
});

describe("rows", () => {
  const record = (metrics: Record<string, string | number>) => ({
    campaignId: "C1",
    date: "2026-11-10",
    metrics,
  });

  it("maps delivery, naming an unnamed campaign by its id", () => {
    expect(
      toCampaignReportRow(record({ impressions: 2200, clicks: "22", cost: "27.16" }), "", "USD"),
    ).toEqual({
      date: "2026-11-10",
      campaignId: "C1",
      campaignName: "AdRoll campaign C1",
      impressions: 2200,
      clicks: 22,
      spend: "27.16",
      currency: "USD",
    });
  });

  it("keeps click-through and view-through conversions apart, dropping empty ones", () => {
    expect(
      toCampaignActionsRows(
        record({ clickThroughs: 3, clickRevenue: "189.99", viewThroughs: 0, viewRevenue: 0 }),
        "USD",
      ),
    ).toEqual([
      {
        date: "2026-11-10",
        campaignId: "C1",
        actionType: "click_through",
        conversions: "3",
        conversionsValue: "189.99",
        currency: "USD",
      },
    ]);
    expect(
      toCampaignActionsRows(
        record({ clickThroughs: 3, clickRevenue: 189.99, viewThroughs: 2, viewRevenue: 40.5 }),
        "USD",
      ).map((r) => [r.actionType, r.conversions, r.conversionsValue]),
    ).toEqual([
      ["click_through", "3", "189.99"],
      ["view_through", "2", "40.5"],
    ]);
  });
});

describe("errors", () => {
  it("sorts AdRoll's statuses into the SDK's errors", () => {
    expect(adrollError(429, "", "12")).toBeInstanceOf(RateLimitedError);
    expect(adrollError(401, "", null)).toBeInstanceOf(ReauthRequiredError);
    expect(adrollError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(adrollError(503, "not json", null)).toBeInstanceOf(TransientError);
    const bad = adrollError(400, JSON.stringify({ errors: [{ id: "E001", msg: "Bad" }] }), null);
    expect(bad).toBeInstanceOf(PermanentError);
    expect(bad.message).toBe("AdRoll 400: E001, Bad");
  });

  it("fails a query answered with errors and no data, naming the error", async () => {
    const ctx = testContext({
      config: { advertisableId: "ADV1" },
      credentials: creds,
      http: async () => Response.json({ data: null, errors: [{ message: "Unknown field" }] }),
    });
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "AdRoll query failed: Unknown field",
    });
  });
});

describe("accounts and config", () => {
  const ctx = (sent: Request[], reply: unknown) =>
    testContext({
      config: { advertisableId: "ADV9" },
      credentials: creds,
      http: async (req) => {
        sent.push(req);
        return Response.json(reply);
      },
    });

  it("lists advertisables in UTC with their currency, the token in a header only", async () => {
    const sent: Request[] = [];
    const reply = {
      data: {
        advertisable: {
          forUser: [
            { eid: "ADV1", name: "Demo Advertisable", currency: "USD" },
            { eid: "ADV2", name: null, currency: null },
          ],
        },
      },
    };
    expect(await connector.listAccounts?.(ctx(sent, reply))).toEqual([
      { id: "ADV1", name: "Demo Advertisable", timeZone: "UTC", currency: "USD" },
      { id: "ADV2", name: "AdRoll advertisable ADV2", timeZone: "UTC", currency: null },
    ]);
    expect(sent[0]?.url).toBe(
      "https://services.adroll.com/reporting/api/v1/query?apikey=demo-client-id",
    );
    expect(sent[0]?.url).not.toContain("demo-access-token");
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer demo-access-token");
    expect(JSON.parse((await sent[0]?.text()) ?? "")).toEqual({
      query: FOR_USER_QUERY,
      variables: {},
    });
  });

  it("fails the check for an advertisable the person can't reach", async () => {
    const reply = { data: { advertisable: { byEID: null } } };
    expect(await connector.check(ctx([], reply))).toEqual({
      ok: false,
      reason: "AdRoll advertisable ADV9 isn't reachable",
    });
  });

  it("takes an advertisable EID", () => {
    expect(configSchema.parse({ advertisableId: " ADV1 " })).toEqual({ advertisableId: "ADV1" });
    expect(() => configSchema.parse({ advertisableId: "a/b" })).toThrow();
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
        http: reply(200, { access_token: "a2", refresh_token: "r2", expires_in: 86400 }, sent),
      },
      () => Date.parse("2026-12-01T00:00:00Z"),
    );
    expect(got).toEqual({
      credentials: { ...creds, accessToken: "a2", refreshToken: "r2" },
      expiresAt: "2026-12-02T00:00:00.000Z",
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

  it("saves each rotated refresh token before use, and spends each one only once", async () => {
    // The hook dates expiry from the real clock, so the test's instants follow it.
    const t0 = Date.now();
    const at = (hours: number) => new Date(t0 + hours * 3_600_000).toISOString();
    let stored: StoredCredentials<Credentials> = { credentials: creds, expiresAt: at(0) };
    const saves: string[] = [];
    const store: CredentialStore<Credentials> = {
      withLock: (_id, fn) =>
        fn(stored, async (next) => {
          stored = next;
          saves.push(next.credentials.refreshToken);
        }),
    };
    const spent: string[] = [];
    let n = 0;
    const http = async (req: Request) => {
      const form = new URLSearchParams(await req.text());
      spent.push(form.get("refresh_token") ?? "");
      n += 1;
      return Response.json({
        access_token: `access-${n}`,
        refresh_token: `refresh-${n}`,
        expires_in: 86400,
      });
    };
    const ctx = { loginId: "login-1", http, signal, log: () => {} };
    const first = await freshCredentials(connector, store, ctx, { now: at(0) });
    expect(first.refreshToken).toBe("refresh-1");
    expect(saves).toEqual(["refresh-1"]);
    // Still fresh: no second refresh, so no token is spent twice.
    await freshCredentials(connector, store, ctx, { now: at(1) });
    expect(spent).toEqual(["demo-refresh-token"]);
    // Minutes before the day's token runs out, the saved rotated token is the one traded, never the
    // spent one.
    const next = await freshCredentials(connector, store, ctx, { now: at(23.95) });
    expect(spent).toEqual(["demo-refresh-token", "refresh-1"]);
    expect(next).toEqual({ ...creds, accessToken: "access-2", refreshToken: "refresh-2" });
    expect(stored.credentials.refreshToken).toBe("refresh-2");
  });

  it("asks for a new sign-in when the refresh token is refused", async () => {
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
