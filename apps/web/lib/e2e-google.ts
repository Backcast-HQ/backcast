// A stand-in for Google's token, userinfo and Sheets endpoints, for a server of CSV files, and for a
// JSON API, so the browser checks can walk the sheet, file and HTTP request wizards to the end
// without reaching the network.
// Only with BACKCAST_E2E_FAKE_GOOGLE=on and outside production, as lib/clock.ts pins time; every
// other request goes to the network. Spreadsheet ids starting "1E2eSheet" are answered; any other
// id is a 404. On the file host, any path ending ".csv" is the same file. GA4's metadata and
// compatibility check, and Google Ads' field service and searchStream, are answered for the demo's
// property and account through the stand-in login `e2eDemoLogin` gives them only (ADR 0044), so
// the Fields page's catalog can be read; every value is invented.
import { guardedHttp } from "@backcast/connectors-sdk/egress";

type Http = (request: Request) => Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The fake sheet: a header row and a month of hand-kept rows, with the mistakes people make. */
export function e2eSheetValues(): unknown[][] {
  const rows: unknown[][] = [["Date", "Channel", "Spend", "Leads", "Notes"]];
  for (let day = 1; day <= 12; day++) {
    // Sheets sends dates as serial numbers: 46357 is 2026-12-01.
    rows.push([46356 + day, day % 2 ? "Radio" : "Print", 100 + day * 12.5, day % 4 ? day : "n/a"]);
  }
  rows.push(["Total", "", 1000, 70, "checked"]);
  return rows;
}

/** Where the fake CSV files are. */
export const E2E_FILE_HOST = "https://files.e2e.example";

/** The fake CSV file: a month of exported rows, separated by semicolons, the European way. */
export function e2eCsvText(): string {
  const lines = ["Datum;Kanal;Kosten;Leads"];
  for (let day = 1; day <= 12; day++) {
    const cost = (100 + day * 12.5).toFixed(2).replace(".", ",");
    lines.push(
      `${String(day).padStart(2, "0")}.12.2026;${day % 2 ? "Radio" : "Print"};${cost};${day}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Where the fake JSON API is: any path ending /daily, behind a bearer token starting e2e-http-. */
export const E2E_API_HOST = "https://api.e2e.example";

/**
 * The fake JSON API: two channels a day between `start` and `end`, five records a page under
 * data.rows, page numbers from 1. Every value is invented.
 */
function fakeApi(request: Request, url: URL): Response | null {
  if (url.origin !== E2E_API_HOST) return null;
  if (!request.headers.get("authorization")?.startsWith("Bearer e2e-http-")) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!url.pathname.endsWith("/daily")) return json({ error: "not found" }, 404);
  const from = url.searchParams.get("start") ?? "";
  const to = url.searchParams.get("end") ?? "";
  const rows: unknown[] = [];
  const day = new Date(`${from}T00:00:00Z`);
  for (let n = 0; n < 62 && day.toISOString().slice(0, 10) <= to; n++) {
    const date = day.toISOString().slice(0, 10);
    rows.push({
      date,
      channel: { name: "Radio" },
      metrics: { spend: 100 + n * 12.5, calls: n % 4 },
    });
    rows.push({ date, channel: { name: "Print" }, metrics: { spend: 40.25, calls: 1 } });
    day.setUTCDate(day.getUTCDate() + 1);
  }
  const page = Number(url.searchParams.get("page") ?? "1");
  return json({ data: { rows: rows.slice((page - 1) * 5, page * 5) } });
}

/**
 * Klaviyo's accounts and metrics, for keys starting "pk_e2e_": the account's id is the rest of the
 * key, so each spec's key is its own account. It has no "Placed Order" metric, so its conversion
 * metric must be chosen. Any other key goes to the network.
 */
function fakeKlaviyo(request: Request, url: URL): Response | null {
  const key = request.headers.get("authorization")?.replace(/^Klaviyo-API-Key /, "") ?? "";
  if (url.origin !== "https://a.klaviyo.com" || !key.startsWith("pk_e2e_")) return null;
  const page = (data: unknown[]) => json({ data, links: { next: null } });
  if (url.pathname === "/api/accounts/") {
    return page([
      {
        id: key.slice("pk_e2e_".length),
        attributes: {
          contact_information: { organization_name: "E2E Klaviyo account" },
          timezone: "America/New_York",
          preferred_currency: "USD",
        },
      },
    ]);
  }
  if (url.pathname === "/api/metrics/") {
    const metric = (id: string, name: string, source: string) => ({
      id,
      attributes: { name, integration: { name: source } },
    });
    return page([
      metric("E2eOpn", "Opened Email", "Klaviyo"),
      metric("E2eOrd", "Ordered Product", "API"),
    ]);
  }
  return json({ errors: [{ code: "not_found" }] }, 404);
}

/**
 * Semrush, for keys starting "e2esemrush" (250,000 units) or "e2ezerounits" (none): the key's
 * one project tracks `shop-<the key's last 8 characters>.example`, so each spec's key is its own
 * domain. Any other key goes to the network.
 */
function fakeSemrush(url: URL): Response | null {
  const key = url.searchParams.get("key") ?? "";
  if (!key.startsWith("e2esemrush") && !key.startsWith("e2ezerounits")) return null;
  if (url.origin === "https://www.semrush.com" && url.pathname === "/users/countapiunits.html") {
    return new Response(key.startsWith("e2ezerounits") ? "0" : "250000");
  }
  if (url.origin === "https://api.semrush.com" && url.pathname === "/management/v1/projects") {
    return json([
      {
        url: `shop-${key.slice(-8)}.example`,
        project_id: 1000001,
        project_name: "E2E store",
        tools: [{ tool: "tracking" }],
      },
    ]);
  }
  return new Response("ERROR 50 :: NOTHING FOUND");
}

/**
 * Okendo, for API keys starting "e2eokendo" (the store lists no reviews) or "e2enoaccess" (no
 * Merchant API access, 403); Judge.me, for tokens starting "e2ejudgeme", whose shop is named
 * after its domain and lists no reviews; and Yotpo, for secrets starting "e2eyotpo" (the store
 * lists no reviews) or "e2enoaccess" (no API access, 403). Anything else goes to the network.
 */
async function fakeYotpo(request: Request, url: URL): Promise<Response | null> {
  if (url.origin !== "https://api.yotpo.com") return null;
  if (request.method === "POST" && url.pathname.endsWith("/access_tokens")) {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => null);
    const secret =
      typeof body === "object" && body !== null && "secret" in body ? String(body.secret) : "";
    if (secret.startsWith("e2enoaccess")) return json({ message: "Forbidden" }, 403);
    if (!secret.startsWith("e2eyotpo")) return null;
    return json({ access_token: "e2eyotpo-token" });
  }
  if (request.headers.get("x-yotpo-token") !== "e2eyotpo-token") return null;
  if (/^\/v1\/apps\/[^/]+\/reviews$/.test(url.pathname)) return json({ reviews: [] });
  return json({ message: "Not found" }, 404);
}

/** Okendo and Judge.me, as above; Yotpo trades a secret for a token first, so it awaits. */
function fakeReviewApps(request: Request, url: URL): Response | null {
  if (url.origin === "https://api.okendo.io") {
    const auth = request.headers.get("authorization") ?? "";
    const pair = auth.startsWith("Basic ")
      ? Buffer.from(auth.slice("Basic ".length), "base64").toString("utf8")
      : "";
    const key = pair.slice(pair.indexOf(":") + 1);
    if (key.startsWith("e2enoaccess")) return json({ message: "Forbidden" }, 403);
    if (!key.startsWith("e2eokendo")) return null;
    if (url.pathname === "/enterprise/reviews") return json({ reviews: [] });
    return json({ message: "Not found" }, 404);
  }
  if (url.origin === "https://api.judge.me") {
    if (!request.headers.get("x-api-token")?.startsWith("e2ejudgeme")) return null;
    const domain = url.searchParams.get("shop_domain") ?? "";
    if (url.pathname === "/api/v1/shops/info") {
      return json({ shop: { name: `E2E shop ${domain.split(".")[0] ?? ""}`, domain } });
    }
    if (url.pathname === "/api/v1/reviews")
      return json({ current_page: 1, per_page: 100, reviews: [] });
    return json({ error: "Not found" }, 404);
  }
  return null;
}

/**
 * Mailchimp, for keys on the `us21` data center whose 32 hex characters start "e2e0": one account
 * per key, `Example Outfitters <the key's hex characters 25 to 32>`, with no campaigns and no
 * store. Keys starting "e2e0dead" are refused as a deleted key is. Any other key goes to the
 * network.
 */
function fakeMailchimp(request: Request, url: URL): Response | null {
  if (url.origin !== "https://us21.api.mailchimp.com") return null;
  const key = (request.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  if (!/^e2e0[0-9a-f]{28}-us21$/.test(key)) return null;
  if (key.startsWith("e2e0dead")) {
    return json(
      { title: "API Key Invalid", status: 401, detail: "Your API key may be invalid." },
      401,
    );
  }
  const tail = key.slice(24, 32);
  if (url.pathname === "/3.0/") {
    return json({
      account_id: `e2e${tail}`,
      account_name: `Example Outfitters ${tail}`,
      account_timezone: "America/Denver",
    });
  }
  if (url.pathname === "/3.0/reports") return json({ reports: [], total_items: 0 });
  if (url.pathname === "/3.0/ecommerce/stores") return json({ stores: [], total_items: 0 });
  return json({ title: "Resource Not Found", status: 404 }, 404);
}

/**
 * CallRail, for keys starting "e2ecallrail" (ADR 0049): one agency account whose companies are
 * `Example HVAC <the key's last 8 characters>` and a disabled one, so each spec's key is its own
 * company. Any other key goes to the network; a key starting "e2ecallrailnoapi" is refused as a
 * user without API access is.
 */
function fakeCallRail(request: Request, url: URL): Response | null {
  if (url.origin !== "https://api.callrail.com") return null;
  const auth = request.headers.get("Authorization") ?? "";
  const prefix = 'Token token="';
  if (!auth.startsWith(prefix) || !auth.endsWith('"')) return null;
  const key = auth.slice(prefix.length, -1);
  if (!key.startsWith("e2ecallrail")) return null;
  if (key.startsWith("e2ecallrailnoapi")) {
    return json({ error: "API access is disabled for this user" }, 403);
  }
  const account = "ACCe2e0000000000000000000000000a1";
  const tail = key.slice(-8);
  const companies = [
    {
      id: `COMe2e${tail}`,
      name: `Example HVAC ${tail}`,
      status: "active",
      time_zone: "America/Denver",
    },
    {
      id: `COMe2eoff${tail}`,
      name: `Example Dental ${tail}`,
      status: "disabled",
      time_zone: "America/Chicago",
    },
  ];
  const page = (key: string, items: unknown[]) =>
    json({ page: 1, per_page: 250, total_pages: 1, total_records: items.length, [key]: items });
  if (url.pathname === "/v3/a.json") {
    return page("accounts", [{ id: account, name: "Example Agency", hipaa_account: false }]);
  }
  if (url.pathname === `/v3/a/${account}/companies.json`) return page("companies", companies);
  const company = companies.find((c) => url.pathname === `/v3/a/${account}/companies/${c.id}.json`);
  if (company) return json(company);
  if (url.pathname === `/v3/a/${account}/trackers.json`) return page("trackers", []);
  if (url.pathname === `/v3/a/${account}/calls.json`) {
    return json({ per_page: 250, has_next_page: false, next_page: null, calls: [] });
  }
  if (url.pathname === `/v3/a/${account}/form_submissions.json`) {
    return page("form_submissions", []);
  }
  return json({ error: "Not found" }, 404);
}

/** The last 8 characters of a stand-in token, which name each spec's own account. */
const tailOf = (token: string) => token.slice(-8);
/** A tail as digits, for platforms whose ids are numbers. */
const digitsOf = (tail: string) => String(Number.parseInt(tail, 16) || 0).padStart(10, "0");

/**
 * Organic TikTok's account holder login and Accounts API (ADR 0050), for refresh tokens starting
 * "e2e-tiktok-account-": the refresh names an account `-000e2e<the token's last 8 characters>`,
 * a Verified Business Account called `E2E Roasters <the same>`, so each spec's token is its own
 * account. Its days and posts are empty. Any other token goes to the network (or e2e/fake-tiktok.mjs,
 * TikTok Ads' stand-in).
 */
async function fakeTikTokAccount(request: Request, url: URL): Promise<Response | null> {
  if (url.origin !== "https://business-api.tiktok.com") return null;
  const path = url.pathname.replace(/^\/open_api\/v[\d.]+/, "");
  const reply = (data: unknown, code = 0) =>
    json({ code, message: code === 0 ? "OK" : "error", request_id: "e2e", data });
  if (request.method === "POST" && path.startsWith("/tt_user/oauth2/")) {
    const body = (await request
      .clone()
      .json()
      .catch(() => ({}))) as Record<string, string | undefined>;
    const token = body.refresh_token ?? body.auth_code ?? "";
    if (!token.startsWith("e2e-tiktok-account-")) return null;
    const tail = tailOf(token);
    return reply({
      access_token: `e2e-tiktok-account-access-${tail}`,
      expires_in: 86400,
      refresh_token: `e2e-tiktok-account-refresh-${tail}`,
      refresh_token_expires_in: 31536000,
      open_id: `-000e2e${tail}`,
    });
  }
  const access = request.headers.get("access-token") ?? "";
  if (!access.startsWith("e2e-tiktok-account-access-")) return null;
  const tail = tailOf(access);
  if (url.searchParams.get("business_id") !== `-000e2e${tail}`) {
    return reply({}, 40001);
  }
  if (path === "/business/get/") {
    return reply({
      display_name: `E2E Roasters ${tail}`,
      username: `e2e.roasters.${tail}`,
      followers_count: 1200,
      videos_count: 14,
      is_business_account: true,
      has_advanced_access: true,
      metrics: [],
    });
  }
  if (path === "/business/video/list/") return reply({ videos: [], cursor: 0, has_more: false });
  return reply({}, 40002);
}

/**
 * Organic Pinterest (ADR 0050), for refresh tokens starting "e2e-pinterest-": the login's own
 * business profile `E2E Roasters <the token's last 8 characters>`, and through a shared ad account
 * a second, `E2E Tea House <the same>`, so each spec's token is its own profiles. Their days are
 * empty. Any other token goes to the network.
 */
async function fakePinterest(request: Request, url: URL): Promise<Response | null> {
  if (url.origin !== "https://api.pinterest.com") return null;
  if (request.method === "POST" && url.pathname === "/v5/oauth/token") {
    const form = new URLSearchParams(await request.clone().text());
    const refresh = form.get("refresh_token") ?? form.get("code") ?? "";
    if (!refresh.startsWith("e2e-pinterest-")) return null;
    return json({
      access_token: `e2e-pinterest-access-${tailOf(refresh)}`,
      refresh_token: refresh,
      expires_in: 2592000,
      refresh_token_expires_in: 5184000,
    });
  }
  const access = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!access.startsWith("e2e-pinterest-access-")) return null;
  const tail = tailOf(access);
  const digits = digitsOf(tail);
  const own = { id: `1${digits}`, name: `E2E Roasters ${tail}`, username: `e2e.roasters.${tail}` };
  const shared = { id: `2${digits}`, name: `E2E Tea House ${tail}`, username: `e2e.tea.${tail}` };
  const sharedAdAccount = `54${digits}`;
  const profile = (p: typeof own) => ({
    account_type: "BUSINESS",
    id: p.id,
    username: p.username,
    business_name: p.name,
    follower_count: 4200,
  });
  if (url.pathname === "/v5/user_account") {
    const via = url.searchParams.get("ad_account_id");
    if (!via) return json(profile(own));
    if (via === sharedAdAccount) return json(profile(shared));
    return json({ code: 29, message: "You are not permitted to access that resource." }, 403);
  }
  if (url.pathname === "/v5/ad_accounts") {
    return json({
      items: [{ id: sharedAdAccount, name: `E2E Tea House Ads ${tail}` }],
      bookmark: null,
    });
  }
  if (url.pathname === "/v5/user_account/analytics") {
    return json({ all: { daily_metrics: [], summary_metrics: {} } });
  }
  return json({ code: 404, message: "Not found" }, 404);
}

/**
 * The refresh token of the stand-in login the demo's GA4 and Google Ads connections are reached
 * through in e2e runs (`e2eDemoLogin`). The fake token endpoint below trades it for `e2e-` and the
 * token, as it does every refresh token.
 */
export const E2E_DEMO_GOOGLE_TOKEN = "e2e-demo-source-fields";
const DEMO_ACCESS = `Bearer e2e-${E2E_DEMO_GOOGLE_TOKEN}`;
/** The demo's GA4 property and Google Ads account (packages/demo/src/load.ts). */
const DEMO_PROPERTY = "555000123";
const DEMO_CUSTOMER = "5550001234";

/** Each demo account the stand-in login reaches, and the config a sync of it would read. */
const DEMO_ACCOUNTS: Record<string, { account: string; config: Record<string, string> }> = {
  ga4: { account: `properties/${DEMO_PROPERTY}`, config: { propertyId: DEMO_PROPERTY } },
  "google-ads": { account: "555-000-1234", config: { customerId: DEMO_CUSTOMER } },
};

/**
 * A stand-in login for the demo's GA4 property or Google Ads account, in e2e runs only (as
 * `connectHttp`'s fake), so the Fields page can read their catalogs (ADR 0044): the demo has no
 * logins, and a real one linked to its connections would change what every page says of them
 * (syncing, Sync now, health). Its credentials are invented and never stored; the access token is
 * stale, so it's traded at the fake token endpoint like any login's. The config is what the demo's
 * connections would hold had a sign-in made them. Null for anything else.
 */
export function e2eDemoLogin(
  provider: string,
  externalAccountId: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { credentials: Record<string, string>; config: Record<string, string> } | null {
  if (env.BACKCAST_E2E_FAKE_GOOGLE !== "on" || env.NODE_ENV === "production") return null;
  const demo = DEMO_ACCOUNTS[provider];
  if (!demo || demo.account !== externalAccountId) return null;
  return {
    credentials: {
      clientId: "e2e-only-google-client",
      clientSecret: "e2e-only-google-secret",
      refreshToken: E2E_DEMO_GOOGLE_TOKEN,
      accessToken: "e2e-stale",
    },
    config: demo.config,
  };
}

const ga4Dimension = (apiName: string, uiName: string, category: string, custom = false) => ({
  apiName,
  uiName,
  description: `${uiName}.`,
  category,
  ...(custom ? { customDefinition: true } : {}),
});
const ga4Metric = (apiName: string, uiName: string, type: string, category: string) => ({
  apiName,
  uiName,
  description: `${uiName}.`,
  type,
  category,
  ...(apiName.startsWith("customEvent:") ? { customDefinition: true } : {}),
});

/**
 * The demo property's metadata, in the shape of GA4's `getMetadata`: the fields the GA4 connector
 * lands, the demo's own picks, a field for each browser-check project to pick and remove
 * ("E2E source fields …"), a personal field and a rate, neither offered. Every name is invented.
 */
export function e2eGa4Metadata(): unknown {
  return {
    name: `properties/${DEMO_PROPERTY}/metadata`,
    dimensions: [
      ga4Dimension("date", "Date", "Time"),
      ga4Dimension("eventName", "Event name", "Event"),
      ga4Dimension("sessionDefaultChannelGroup", "Session default channel group", "Traffic source"),
      ga4Dimension("pagePath", "Page path", "Page / screen"),
      ga4Dimension("deviceCategory", "Device category", "Platform / device"),
      ga4Dimension("firstUserSource", "First user source", "Traffic source"),
      ga4Dimension("customEvent:form_id", "Form ID", "Custom", true),
      // Each browser-check project's own (e2e/source-fields.spec.ts); "phone" in an id would read
      // as a person's phone number (ADR 0044, Decision 7), so the ids say narrow and wide.
      ga4Dimension("customEvent:e2e_sf_narrow", "E2E source fields phone", "Custom", true),
      ga4Dimension("customEvent:e2e_sf_wide", "E2E source fields desktop", "Custom", true),
      ga4Dimension("customUser:customer_email", "Customer email", "Custom", true),
    ],
    metrics: [
      ga4Metric("eventCount", "Event count", "TYPE_INTEGER", "Event"),
      ga4Metric("keyEvents", "Key events", "TYPE_FLOAT", "Event"),
      ga4Metric("eventValue", "Event value", "TYPE_CURRENCY", "Event"),
      ga4Metric("sessions", "Sessions", "TYPE_INTEGER", "Session"),
      ga4Metric("activeUsers", "Active users", "TYPE_INTEGER", "User"),
      ga4Metric("scrolledUsers", "Scrolled users", "TYPE_INTEGER", "User"),
      ga4Metric("customEvent:quote_value", "Quote value", "TYPE_CURRENCY", "Custom"),
      ga4Metric("bounceRate", "Bounce rate", "TYPE_FLOAT", "Session"),
    ],
  };
}

/** GA4's `checkCompatibility` for the demo property: every field asked about is compatible. */
async function ga4Compatibility(request: Request): Promise<Response> {
  const asked = (await request.clone().json()) as {
    dimensions?: { name: string }[];
    metrics?: { name: string }[];
  };
  return json({
    dimensionCompatibilities: (asked.dimensions ?? []).map((d) => ({
      dimensionMetadata: { apiName: d.name },
      compatibility: "COMPATIBLE",
    })),
    metricCompatibilities: (asked.metrics ?? []).map((m) => ({
      metricMetadata: { apiName: m.name },
      compatibility: "COMPATIBLE",
    })),
  });
}

/** The demo property's catalog and checks, for the demo's own login only. */
async function fakeGa4(request: Request, url: URL): Promise<Response | null> {
  if (url.origin !== "https://analyticsdata.googleapis.com") return null;
  if (request.headers.get("authorization") !== DEMO_ACCESS) return null;
  const base = `/v1beta/properties/${DEMO_PROPERTY}`;
  if (request.method === "GET" && url.pathname === `${base}/metadata`) {
    return json(e2eGa4Metadata());
  }
  if (request.method === "POST" && url.pathname === `${base}:checkCompatibility`) {
    return ga4Compatibility(request);
  }
  return null;
}

/** The core measures the demo account's resources report, and what they're selectable with. */
const ADS_CORE = [
  "metrics.impressions",
  "metrics.clicks",
  "metrics.cost_micros",
  "metrics.conversions",
  "metrics.conversions_value",
  "metrics.all_conversions",
  "metrics.all_conversions_value",
];
const ADS_SEGMENTS = [
  "segments.date",
  "segments.week",
  "segments.month",
  "segments.ad_network_type",
  "segments.device",
];
const ADS_METRICS = [...ADS_CORE, "metrics.phone_calls", "metrics.ctr"];

const adsField = (name: string, category: string, dataType: string, extra: object = {}) => ({
  resourceName: `googleAdsFields/${name}`,
  name,
  category,
  selectable: true,
  dataType,
  ...extra,
});

/**
 * The demo account's fields, in the shape of `googleAdsFields:search`, answered by which of the
 * Google Ads connector's queries asked: the resources, the segments and metrics, or a resource's
 * attributes. Every name is from Google's reference; nothing is read from an account.
 */
export function e2eAdsFields(query: string): unknown[] {
  if (query.includes("WHERE name IN")) {
    return ["campaign", "ad_group"].map((name) =>
      adsField(name, "RESOURCE", "MESSAGE", {
        selectableWith: [...ADS_SEGMENTS, "customer.currency_code"],
        segments: ADS_SEGMENTS,
        metrics: ADS_METRICS,
      }),
    );
  }
  if (query.includes("category IN ('SEGMENT', 'METRIC')")) {
    const withMetrics = { selectableWith: ADS_CORE };
    const withSegments = { selectableWith: ADS_SEGMENTS };
    return [
      adsField("segments.date", "SEGMENT", "DATE"),
      adsField("segments.week", "SEGMENT", "DATE"),
      adsField("segments.month", "SEGMENT", "DATE"),
      adsField("segments.ad_network_type", "SEGMENT", "ENUM", withMetrics),
      adsField("segments.device", "SEGMENT", "ENUM", withMetrics),
      adsField("metrics.impressions", "METRIC", "INT64", withSegments),
      adsField("metrics.clicks", "METRIC", "INT64", withSegments),
      adsField("metrics.cost_micros", "METRIC", "INT64", withSegments),
      adsField("metrics.conversions", "METRIC", "DOUBLE", withSegments),
      adsField("metrics.conversions_value", "METRIC", "DOUBLE", withSegments),
      adsField("metrics.all_conversions", "METRIC", "DOUBLE", withSegments),
      adsField("metrics.all_conversions_value", "METRIC", "DOUBLE", withSegments),
      adsField("metrics.phone_calls", "METRIC", "INT64", withSegments),
      adsField("metrics.ctr", "METRIC", "DOUBLE", withSegments),
    ];
  }
  const resource = /name LIKE '([a-z_]+)\.%'/.exec(query)?.[1];
  if (resource === "campaign") {
    return [
      adsField("campaign.id", "ATTRIBUTE", "INT64"),
      adsField("campaign.name", "ATTRIBUTE", "STRING"),
      adsField("campaign.advertising_channel_type", "ATTRIBUTE", "ENUM"),
      adsField("campaign.bidding_strategy_type", "ATTRIBUTE", "ENUM"),
    ];
  }
  if (resource === "ad_group") {
    return [
      adsField("ad_group.id", "ATTRIBUTE", "INT64"),
      adsField("ad_group.name", "ATTRIBUTE", "STRING"),
      adsField("ad_group.type", "ATTRIBUTE", "ENUM"),
    ];
  }
  return [];
}

/**
 * Google Ads' field service and the demo account's `searchStream`, for the demo's own login only.
 * The field service isn't per account, so the login decides; a stream answers one batch with no
 * rows, as Google answers a query over days with no data.
 */
async function fakeGoogleAds(request: Request, url: URL): Promise<Response | null> {
  if (url.origin !== "https://googleads.googleapis.com") return null;
  if (request.headers.get("authorization") !== DEMO_ACCESS) return null;
  const path = url.pathname.replace(/^\/v\d+/, "");
  if (request.method !== "POST") return null;
  if (path === "/googleAdsFields:search") {
    const { query } = (await request.clone().json()) as { query?: string };
    const results = e2eAdsFields(query ?? "");
    return json({ results, totalResultsCount: String(results.length) });
  }
  if (path === `/customers/${DEMO_CUSTOMER}/googleAds:searchStream`) {
    return json([{ results: [], fieldMask: "customer.currencyCode", requestId: "e2e-request" }]);
  }
  return null;
}

const GRANT = "e2e-grant.";

/**
 * The code a spec sends back from its stand-in for Google's consent screen: the fake token
 * endpoint trades it for this refresh token, saying these scopes were granted.
 */
export function e2eGrantCode(refreshToken: string, scope: string): string {
  return GRANT + Buffer.from(JSON.stringify({ refreshToken, scope })).toString("base64url");
}

function readGrantCode(code: string): { refreshToken: string; scope: string } | null {
  if (!code.startsWith(GRANT)) return null;
  try {
    const grant: unknown = JSON.parse(
      Buffer.from(code.slice(GRANT.length), "base64url").toString("utf8"),
    );
    if (
      grant &&
      typeof grant === "object" &&
      "refreshToken" in grant &&
      "scope" in grant &&
      typeof grant.refreshToken === "string" &&
      typeof grant.scope === "string" &&
      grant.refreshToken
    ) {
      return { refreshToken: grant.refreshToken, scope: grant.scope };
    }
  } catch {
    // not one of ours
  }
  return null;
}

async function fakeGoogle(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const klaviyo =
    fakeKlaviyo(request, url) ??
    fakeApi(request, url) ??
    fakeSemrush(url) ??
    fakeReviewApps(request, url) ??
    fakeCallRail(request, url) ??
    fakeMailchimp(request, url) ??
    (await fakeYotpo(request, url));
  if (klaviyo) return klaviyo;
  const organic = (await fakeTikTokAccount(request, url)) ?? (await fakePinterest(request, url));
  if (organic) return organic;
  const ga4 = (await fakeGa4(request, url)) ?? (await fakeGoogleAds(request, url));
  if (ga4) return ga4;
  if (url.origin === E2E_FILE_HOST) {
    return url.pathname.endsWith(".csv")
      ? new Response(e2eCsvText(), { headers: { "Content-Type": "text/csv" } })
      : new Response("Not found", { status: 404 });
  }
  if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(await request.clone().text());
    const code = form.get("code") ?? "";
    if (form.get("grant_type") === "authorization_code") {
      // A sign-in's code, as a spec makes it: the refresh token to grant and the scopes the
      // person left ticked (e2eGrantCode). Any other code is refused, as Google refuses a bad one.
      const grant = readGrantCode(code);
      if (!grant) return json({ error: "invalid_grant" }, 400);
      return json({
        access_token: `e2e-${grant.refreshToken}`,
        refresh_token: grant.refreshToken,
        scope: grant.scope,
        expires_in: 3599,
      });
    }
    // The access token carries the refresh token, so each spec's login is its own Google user.
    const refresh = form.get("refresh_token") ?? "";
    return json({ access_token: `e2e-${refresh}`, expires_in: 3599 });
  }
  if (url.origin === "https://openidconnect.googleapis.com") {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    return json({ sub: token.slice(0, 100) || "e2e" });
  }
  if (url.origin !== "https://sheets.googleapis.com") return null;
  const m = /^\/v4\/spreadsheets\/([^/]+)(\/values\/.+)?$/.exec(url.pathname);
  const id = m?.[1] ?? "";
  if (!id.startsWith("1E2eSheet")) {
    return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
  }
  if (!m?.[2]) {
    return json({
      spreadsheetId: id,
      properties: { title: "E2E media plan", locale: "en_US" },
      sheets: [{ properties: { title: "Spend" } }, { properties: { title: "Notes" } }],
    });
  }
  const range = decodeURIComponent(m[2].slice("/values/".length));
  return json({ values: range.startsWith("'Spend'") ? e2eSheetValues() : [] });
}

/** What connectors reach the network through (ADR 0040): never the global fetch, which Next wraps. */
const network = guardedHttp();

/**
 * The connect flow's HTTP, which connectors get as `ctx.http`: the guarded network, which only
 * reaches public addresses. In e2e runs, the fake here first, then the global fetch, which the
 * other platforms' stand-ins (e2e/fake-*.mjs, loaded into `next dev`) patch. `send` and `standIns`
 * are for tests.
 */
export function connectHttp(
  env: Record<string, string | undefined> = process.env,
  send: Http = network,
  standIns: Http = (request) => fetch(request),
): Http {
  if (env.BACKCAST_E2E_FAKE_GOOGLE !== "on" || env.NODE_ENV === "production") return send;
  // Never in production (above).
  return async (request) => (await fakeGoogle(request)) ?? standIns(request);
}
