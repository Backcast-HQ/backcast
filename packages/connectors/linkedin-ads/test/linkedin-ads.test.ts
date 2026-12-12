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
  analyticsQuery,
  connector,
  ELEMENT_CAP,
  linkedinError,
  loadCampaigns,
  readAnalytics,
  refreshAccessToken,
  spans,
  toCampaignActionsRows,
  toCampaignReportRow,
  urnId,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const all = recordings as Recording[];
const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};
const ACCOUNT = "512345678";

function context(http: (req: Request) => Promise<Response>) {
  return testContext({ config: { adAccountId: ACCOUNT }, credentials, http });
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

const element = (fields: Record<string, unknown>, id = 600000001) => ({
  pivotValues: [`urn:li:sponsoredCampaign:${id}`],
  dateRange: {
    start: { year: 2026, month: 12, day: 3 },
    end: { year: 2026, month: 12, day: 3 },
  },
  ...fields,
});

describe("rows", () => {
  const campaigns = new Map([
    [
      "600000001",
      { name: "Demo Campaign 1", objective: "WEBSITE_CONVERSION", group: "Demo Group A" },
    ],
  ]);

  it("keeps spend an exact decimal and names the campaign from the campaign list", () => {
    const row = toCampaignReportRow(
      element({
        costInLocalCurrency: "19.91833",
        impressions: 1200,
        clicks: 31,
        totalEngagements: 40,
      }),
      campaigns,
      "USD",
    );
    expect(row).toMatchObject({
      date: "2026-12-03",
      campaignId: "600000001",
      campaignName: "Demo Campaign 1",
      objective: "WEBSITE_CONVERSION",
      campaignGroup: "Demo Group A",
      spend: "19.91833",
      impressions: 1200,
      clicks: 31,
      landingPageClicks: 0,
      engagements: 40,
      currency: "USD",
    });
  });

  it("leaves a campaign missing from the list unnamed, for the warehouse to name by id", () => {
    const row = toCampaignReportRow(element({}, 600000009), campaigns, "USD");
    expect(row.campaignName).toBe("");
    expect(row.objective).toBeUndefined();
    expect(row.spend).toBe("0");
  });

  it("refuses a fractional count and a float that isn't a decimal", () => {
    expect(() => toCampaignReportRow(element({ clicks: 1.5 }), campaigns, "USD")).toThrow(/count/);
    expect(() =>
      toCampaignReportRow(element({ costInLocalCurrency: 1e-7 }), campaigns, "USD"),
    ).toThrow(/decimal/);
  });

  it("refuses a pivot that isn't a campaign URN", () => {
    expect(() =>
      toCampaignReportRow(
        { ...element({}), pivotValues: ["urn:li:sponsoredCampaign:"] },
        campaigns,
        "USD",
      ),
    ).toThrow();
  });

  it("splits conversions into website conversions and Lead Gen Form leads, dropping zeros", () => {
    expect(
      toCampaignActionsRows(
        element({
          externalWebsiteConversions: 3,
          conversionValueInLocalCurrency: "149.85",
          oneClickLeads: 0,
        }),
        "USD",
      ),
    ).toEqual([
      {
        date: "2026-12-03",
        campaignId: "600000001",
        actionType: "external_website_conversions",
        conversions: "3",
        conversionsValue: "149.85",
        currency: "USD",
      },
    ]);
    expect(toCampaignActionsRows(element({ oneClickLeads: 2 }), "USD")).toEqual([
      expect.objectContaining({
        actionType: "one_click_leads",
        conversions: "2",
        conversionsValue: "0",
      }),
    ]);
    expect(toCampaignActionsRows(element({}), "USD")).toEqual([]);
  });
});

describe("requests", () => {
  it("takes a campaign's id from its URN", () => {
    expect(urnId("urn:li:sponsoredCampaign:42")).toBe("42");
    expect(urnId("urn:li:sponsoredAccount:")).toBeNull();
    expect(urnId(42)).toBeNull();
  });

  it("cuts a window into spans of at most 31 days", () => {
    expect(spans({ from: "2026-09-08", to: "2026-12-07" })).toEqual([
      { from: "2026-09-08", to: "2026-10-08" },
      { from: "2026-10-09", to: "2026-11-08" },
      { from: "2026-11-09", to: "2026-12-07" },
    ]);
  });

  it("writes Rest.li structure bare and the account URN encoded", () => {
    const query = analyticsQuery(ACCOUNT, { from: "2026-11-01", to: "2026-11-30" }, [
      "impressions",
    ]);
    expect(query).toContain(
      "dateRange=(start:(year:2026,month:11,day:1),end:(year:2026,month:11,day:30))",
    );
    expect(query).toContain("accounts=List(urn%3Ali%3AsponsoredAccount%3A512345678)");
    expect(query).toContain("fields=dateRange,pivotValues,impressions");
  });

  it("sends the token, version and protocol as headers and never in the URL", async () => {
    const { seen, http } = watching(recordedHttp(all));
    await connector.describeAccount?.(context(http));
    const req = seen[0] as Request;
    expect(req.headers.get("authorization")).toBe("Bearer demo-access-token");
    expect(req.headers.get("linkedin-version")).toBe("202610");
    expect(req.headers.get("x-restli-protocol-version")).toBe("2.0.0");
    for (const r of seen) expect(r.url).not.toContain("demo-access-token");
  });

  it("reads every page of the campaign list, with group names", async () => {
    const campaigns = await loadCampaigns(context(recordedHttp(all)), ACCOUNT);
    expect([...campaigns.keys()]).toEqual(["600000001", "600000002", "600000003"]);
    expect(campaigns.get("600000003")).toEqual({
      name: "Demo Campaign 3",
      objective: "BRAND_AWARENESS",
      group: "Demo Group B",
      format: "STANDARD_UPDATE",
    });
  });

  it("splits a span that hits the element cap and asks again", async () => {
    const asked: string[] = [];
    const http = async (req: Request) => {
      const range = /dateRange=([^&]+)/.exec(req.url)?.[1] ?? "";
      asked.push(range);
      const full = asked.length === 1;
      const elements = full ? new Array(ELEMENT_CAP).fill(element({})) : [element({})];
      return new Response(JSON.stringify({ elements }));
    };
    const out = await readAnalytics(
      context(http),
      ACCOUNT,
      { from: "2026-11-01", to: "2026-11-04" },
      ["impressions"],
    );
    expect(asked).toHaveLength(3);
    expect(asked[1]).toContain("end:(year:2026,month:11,day:2)");
    expect(asked[2]).toContain("start:(year:2026,month:11,day:3)");
    expect(out).toHaveLength(2);
  });

  it("fails rather than store a single day cut short at the cap", async () => {
    const http = async () =>
      new Response(JSON.stringify({ elements: new Array(ELEMENT_CAP).fill(element({})) }));
    await expect(
      readAnalytics(context(http), ACCOUNT, { from: "2026-11-01", to: "2026-11-01" }, [
        "impressions",
      ]),
    ).rejects.toBeInstanceOf(PermanentError);
  });
});

describe("errors", () => {
  it("sorts LinkedIn's statuses", () => {
    expect(linkedinError(429, "", "30")).toBeInstanceOf(RateLimitedError);
    expect(linkedinError(401, '{"message":"Expired"}', null)).toBeInstanceOf(ReauthRequiredError);
    expect(linkedinError(403, "", null)).toBeInstanceOf(AccessDeniedError);
    expect(linkedinError(503, "", null)).toBeInstanceOf(TransientError);
    expect(linkedinError(426, '{"message":"Version retired"}', null)).toBeInstanceOf(
      PermanentError,
    );
    expect(linkedinError(400, "not json", null).message).toBe("LinkedIn 400");
  });

  it("says why a check fails for an account the member can't open", async () => {
    const ctx = context(
      async () => new Response('{"message":"Not enough permissions"}', { status: 403 }),
    );
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "LinkedIn 403: Not enough permissions",
    });
  });
});

describe("logins", () => {
  it("lists every ad account the member has a role on", async () => {
    expect(await discoverAccounts(connector, context(recordedHttp(all)))).toEqual({
      accounts: [
        { id: "512345678", name: "Demo Ad Account", timeZone: null, currency: "USD" },
        { id: "512345679", name: "Demo Ad Account (EU)", timeZone: null, currency: "EUR" },
      ],
      rejected: [],
    });
  });

  it("keeps an account it can list but not open, by its id", async () => {
    const http = async (req: Request) =>
      new URL(req.url).pathname === "/rest/adAccountUsers"
        ? new Response(JSON.stringify({ elements: [{ account: "urn:li:sponsoredAccount:77" }] }))
        : new Response("{}", { status: 403 });
    expect(await connector.listAccounts?.(context(http))).toEqual([
      { id: "77", name: "LinkedIn ad account 77", timeZone: null, currency: null },
    ]);
  });

  it("keys a login by the LinkedIn member", async () => {
    expect(await loginIdentity(connector, context(recordedHttp(all)))).toBe("demoMember1");
  });

  it("refreshes the access token and keeps the refresh token when none comes back", async () => {
    const { seen, http } = watching(
      async () =>
        new Response(JSON.stringify({ access_token: "new-token", expires_in: 5_184_000 })),
    );
    const out = await refreshAccessToken(context(http), () => Date.parse("2026-12-07T00:00:00Z"));
    expect(out.credentials).toEqual({ ...credentials, accessToken: "new-token" });
    expect(out.expiresAt).toBe("2027-02-05T00:00:00.000Z");
    const body = new URLSearchParams(await (seen[0] as Request).text());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("demo-refresh-token");
  });

  it("asks for a new sign-in when LinkedIn refuses the refresh token", async () => {
    // LinkedIn's own answer for a refresh token past its year, or revoked.
    const refused = async () =>
      new Response(
        JSON.stringify({
          error: "invalid_request",
          error_description:
            "The provided authorization grant or refresh token is invalid, expired or revoked",
        }),
        { status: 400 },
      );
    await expect(refreshAccessToken(context(refused))).rejects.toBeInstanceOf(ReauthRequiredError);
    const badApp = async () =>
      new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 });
    await expect(refreshAccessToken(context(badApp))).rejects.toBeInstanceOf(PermanentError);
    const garbled = async () => new Response("<html>", { status: 200 });
    await expect(refreshAccessToken(context(garbled))).rejects.toBeInstanceOf(TransientError);
  });
});

describe("streams", () => {
  it("reads days in UTC and re-reads LinkedIn's 90-day conversion window", () => {
    for (const name of ["campaign_report_daily", "campaign_actions_daily"]) {
      expect(stream(name).timeZone).toBe("utc");
      expect(stream(name).restatementWindowDays).toBe(90);
    }
  });
});
