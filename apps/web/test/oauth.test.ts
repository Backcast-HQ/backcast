import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  appKindOf,
  authorizeUrl,
  callbackPath,
  claimedNonce,
  exchangeCode,
  newNonce,
  googleClient,
  missingScopes,
  nonceLedger,
  OAUTH_PROVIDERS,
  pkceChallenge,
  pkceVerifier,
  shopifyCallbackValid,
  signState,
  TokenExchangeError,
  verifyState,
  type OAuthState,
  type SignInApp,
} from "../lib/oauth.ts";

// Obviously fake values: no platform is called.
const SECRET = "test-only-auth-secret-not-real";
const ENV = {
  BACKCAST_GOOGLE_CLIENT_ID: "google-client.example",
  BACKCAST_GOOGLE_CLIENT_SECRET: "google-secret-not-real",
  BACKCAST_META_APP_ID: "1234",
  BACKCAST_META_APP_SECRET: "meta-secret-not-real",
  BACKCAST_SHOPIFY_CLIENT_ID: "shopify-client",
  BACKCAST_SHOPIFY_CLIENT_SECRET: "shopify-secret-not-real",
  TIKTOK_APP_ID: "7000000000000000009",
  TIKTOK_APP_SECRET: "tiktok-secret-not-real",
  LINKEDIN_CLIENT_ID: "linkedin-client",
  LINKEDIN_CLIENT_SECRET: "linkedin-secret-not-real",
  PINTEREST_APP_ID: "1500001",
  PINTEREST_APP_SECRET: "pinterest-secret-not-real",
  SNAPCHAT_CLIENT_ID: "00000000-0000-4000-8000-0000000005a9",
  SNAPCHAT_CLIENT_SECRET: "snapchat-secret-not-real",
  REDDIT_CLIENT_ID: "reddit-client-not-real",
  REDDIT_CLIENT_SECRET: "reddit-secret-not-real",
  AMAZON_CLIENT_ID: "amzn1.application-oa2-client.00000000000000000000000000000000",
  AMAZON_CLIENT_SECRET: "amazon-secret-not-real",
  CRITEO_CLIENT_ID: "criteo-client-not-real",
  CRITEO_CLIENT_SECRET: "criteo-secret-not-real",
  ADROLL_CLIENT_ID: "adroll-client-not-real",
  ADROLL_CLIENT_SECRET: "adroll-secret-not-real",
  KLAVIYO_CLIENT_ID: "klaviyo-client",
  KLAVIYO_CLIENT_SECRET: "klaviyo-secret-not-real",
  MICROSOFT_CLIENT_ID: "00000000-0000-4000-8000-00000000c11e",
  MICROSOFT_CLIENT_SECRET: "microsoft-secret-not-real",
  MICROSOFT_DEVELOPER_TOKEN: "developer-token-not-real",
};
const NOW = new Date("2026-12-07T12:00:00Z");
const state = (over: Partial<OAuthState> = {}): OAuthState => ({
  provider: "ga4",
  workspaceSlug: "agency",
  brandId: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002",
  userId: "user-1",
  sessionId: "session-1",
  nonce: "n".repeat(32),
  expires: NOW.getTime() / 1000 + 600,
  ...over,
});
// An app as lib/sign-in-apps.ts gives it: Google's from ENV, Meta's and Shopify's as if the
// workspace had added them.
const appFor = (provider: string): SignInApp => {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) throw new Error(`${provider} has no sign-in`);
  const creds = {
    google: [ENV.BACKCAST_GOOGLE_CLIENT_ID, ENV.BACKCAST_GOOGLE_CLIENT_SECRET],
    meta: [ENV.BACKCAST_META_APP_ID, ENV.BACKCAST_META_APP_SECRET],
    shopify: [ENV.BACKCAST_SHOPIFY_CLIENT_ID, ENV.BACKCAST_SHOPIFY_CLIENT_SECRET],
    tiktok: [ENV.TIKTOK_APP_ID, ENV.TIKTOK_APP_SECRET],
    // The same TikTok app as the advertiser login (ADR 0050).
    "tiktok-account": [ENV.TIKTOK_APP_ID, ENV.TIKTOK_APP_SECRET],
    linkedin: [ENV.LINKEDIN_CLIENT_ID, ENV.LINKEDIN_CLIENT_SECRET],
    pinterest: [ENV.PINTEREST_APP_ID, ENV.PINTEREST_APP_SECRET],
    snapchat: [ENV.SNAPCHAT_CLIENT_ID, ENV.SNAPCHAT_CLIENT_SECRET],
    reddit: [ENV.REDDIT_CLIENT_ID, ENV.REDDIT_CLIENT_SECRET],
    amazon: [ENV.AMAZON_CLIENT_ID, ENV.AMAZON_CLIENT_SECRET],
    criteo: [ENV.CRITEO_CLIENT_ID, ENV.CRITEO_CLIENT_SECRET],
    adroll: [ENV.ADROLL_CLIENT_ID, ENV.ADROLL_CLIENT_SECRET],
    klaviyo: [ENV.KLAVIYO_CLIENT_ID, ENV.KLAVIYO_CLIENT_SECRET],
    microsoft: [ENV.MICROSOFT_CLIENT_ID, ENV.MICROSOFT_CLIENT_SECRET],
  }[spec.family] as [string, string];
  return {
    clientId: creds[0],
    clientSecret: creds[1],
    ...(spec.family === "microsoft" ? { developerToken: ENV.MICROSOFT_DEVELOPER_TOKEN } : {}),
    ...spec,
    appId: null,
  };
};
const expect_ = { nonce: "n".repeat(32), userId: "user-1", sessionId: "session-1", now: NOW };

describe("oauth apps", () => {
  it("take Google's client from the environment, only when both halves are set", () => {
    expect(googleClient(ENV)).toEqual({
      clientId: ENV.BACKCAST_GOOGLE_CLIENT_ID,
      clientSecret: ENV.BACKCAST_GOOGLE_CLIENT_SECRET,
    });
    expect(googleClient({ ...ENV, BACKCAST_GOOGLE_CLIENT_SECRET: " " })).toBeNull();
    expect(googleClient({})).toBeNull();
  });

  it("ask for read-only scopes, and a refresh token from Google every time", () => {
    const google = authorizeUrl("gsc", appFor("gsc"), "https://t.example/cb", "st");
    expect(google.origin).toBe("https://accounts.google.com");
    expect(google.searchParams.get("scope")).toBe(
      "openid https://www.googleapis.com/auth/webmasters.readonly",
    );
    expect(google.searchParams.get("access_type")).toBe("offline");
    expect(google.searchParams.get("prompt")).toBe("consent");
    // Incremental: a product added later extends the same Google grant.
    expect(google.searchParams.get("include_granted_scopes")).toBe("true");
    expect(google.searchParams.get("state")).toBe("st");
    expect(google.searchParams.has("client_secret")).toBe(false);
    const sheets = authorizeUrl("sheets", appFor("sheets"), "https://t.example/cb", "st");
    expect(sheets.searchParams.get("scope")).toBe(
      "openid https://www.googleapis.com/auth/spreadsheets.readonly",
    );
    const meta = authorizeUrl("meta-ads", appFor("meta-ads"), "https://t.example/cb", "st");
    // One Meta login for ads and organic (ADR 0046), every scope read-only.
    expect(meta.searchParams.get("scope")).toBe(
      "ads_read,pages_show_list,pages_read_engagement,read_insights,instagram_basic,instagram_manage_insights,business_management",
    );
    const shop = authorizeUrl(
      "shopify",
      appFor("shopify"),
      "https://t.example/cb",
      "st",
      "example.myshopify.com",
    );
    expect(shop.origin).toBe("https://example.myshopify.com");
    expect(shop.searchParams.get("scope")).toBe("read_orders,read_all_orders");
    expect(() =>
      authorizeUrl("shopify", appFor("shopify"), "https://t.example/cb", "st", "evil.example"),
    ).toThrow();
  });

  it("send TikTok's sign-in its own parameter names, and no scopes", () => {
    const url = authorizeUrl("tiktok-ads", appFor("tiktok-ads"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://business-api.tiktok.com/portal/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      app_id: ENV.TIKTOK_APP_ID,
      state: "st",
      redirect_uri: "https://t.example/cb",
    });
  });

  it("asks Microsoft for its Ads scope and a refresh token, through the common tenant", () => {
    const url = authorizeUrl(
      "microsoft-ads",
      appFor("microsoft-ads"),
      "https://t.example/cb",
      "st",
    );
    expect(url.origin + url.pathname).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.MICROSOFT_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      response_mode: "query",
      scope: "https://ads.microsoft.com/msads.manage offline_access",
      prompt: "select_account",
    });
    expect(OAUTH_PROVIDERS["microsoft-ads"]?.fullAccessReason).toMatch(/no read-only permission/);
  });

  it("asks LinkedIn for its read-only ad scopes and the member's profile", () => {
    const url = authorizeUrl("linkedin-ads", appFor("linkedin-ads"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.LINKEDIN_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "r_ads r_ads_reporting r_basicprofile",
    });
  });

  it("asks LinkedIn for a page's statistics through the same family, on its own app (ADR 0022)", () => {
    const url = authorizeUrl(
      "linkedin-pages",
      appFor("linkedin-pages"),
      "https://t.example/cb",
      "st",
    );
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe(
      "r_organization_social rw_organization_admin r_basicprofile",
    );
    expect(OAUTH_PROVIDERS["linkedin-pages"]?.family).toBe("linkedin");
    expect(OAUTH_PROVIDERS["linkedin-pages"]?.fullAccessReason).toMatch(/page admin access/);
  });

  it("signs a TikTok account holder in through the TikTok app, at its own page and callback (ADR 0050)", () => {
    expect(OAUTH_PROVIDERS.tiktok?.family).toBe("tiktok-account");
    expect(appKindOf("tiktok-account")).toBe("tiktok");
    expect(appKindOf("tiktok")).toBe("tiktok");
    expect(appKindOf("pinterest")).toBe("pinterest");
    // TikTok refuses an account holder redirect URL that doesn't end in a slash.
    expect(callbackPath("tiktok-account")).toBe("/api/connect/callback/tiktok-account/");
    expect(callbackPath("tiktok")).toBe("/api/connect/callback/tiktok");
    const url = authorizeUrl(
      "tiktok",
      appFor("tiktok"),
      "https://t.example/api/connect/callback/tiktok-account/",
      "st",
    );
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_key: ENV.TIKTOK_APP_ID,
      scope:
        "user.info.basic,user.info.username,user.info.stats,user.insights,user.account.type,video.list",
      response_type: "code",
      redirect_uri: "https://t.example/api/connect/callback/tiktok-account/",
      state: "st",
    });
  });

  it("asks organic Pinterest for exactly what Pinterest Ads asks, through the same app (ADR 0050)", () => {
    expect(OAUTH_PROVIDERS.pinterest).toEqual(OAUTH_PROVIDERS["pinterest-ads"]);
  });

  it("asks Pinterest for its read-only ad scope and the user's account, comma-separated", () => {
    const url = authorizeUrl(
      "pinterest-ads",
      appFor("pinterest-ads"),
      "https://t.example/cb",
      "st",
    );
    expect(url.origin + url.pathname).toBe("https://www.pinterest.com/oauth/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.PINTEREST_APP_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "ads:read,user_accounts:read",
    });
  });

  it("asks Login with Amazon for the Ads API and the user's id, in the region picked", () => {
    const app = appFor("amazon-ads");
    const url = authorizeUrl("amazon-ads", app, "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://www.amazon.com/ap/oa");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.AMAZON_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "advertising::campaign_management profile:user_id",
    });
    const at = (region: "EU" | "FE") => {
      const u = authorizeUrl(
        "amazon-ads",
        app,
        "https://t.example/cb",
        "st",
        undefined,
        undefined,
        region,
      );
      return u.origin + u.pathname;
    };
    expect(at("EU")).toBe("https://eu.account.amazon.com/ap/oa");
    expect(at("FE")).toBe("https://apac.account.amazon.com/ap/oa");
    // The region rides in the signed state, so the callback trades the code where it was granted.
    const signed = signState(state({ provider: "amazon-ads", region: "EU" }), SECRET);
    expect(
      verifyState(signed, SECRET, {
        nonce: "n".repeat(32),
        userId: "user-1",
        sessionId: "session-1",
        now: NOW,
      })?.region,
    ).toBe("EU");
  });

  it("asks Snapchat for its Marketing API scope", () => {
    const url = authorizeUrl("snapchat-ads", appFor("snapchat-ads"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://accounts.snapchat.com/login/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.SNAPCHAT_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "snapchat-marketing-api",
    });
  });

  it("asks AdRoll for its one scope, all", () => {
    const url = authorizeUrl("adroll", appFor("adroll"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://services.adroll.com/auth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.ADROLL_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "all",
    });
  });

  it("sends Criteo's consent no scope: the app sets its own", () => {
    const url = authorizeUrl("criteo", appFor("criteo"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://consent.criteo.com/request");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.CRITEO_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
    });
  });

  it("asks Reddit for its read-only ads scope, permanently", () => {
    const url = authorizeUrl("reddit-ads", appFor("reddit-ads"), "https://t.example/cb", "st");
    expect(url.origin + url.pathname).toBe("https://www.reddit.com/api/v1/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.REDDIT_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      duration: "permanent",
      scope: "adsread",
    });
  });

  it("asks Klaviyo for its read-only reporting scopes, with a PKCE challenge", () => {
    const verifier = pkceVerifier("n".repeat(32), SECRET);
    const url = authorizeUrl(
      "klaviyo",
      appFor("klaviyo"),
      "https://t.example/cb",
      "st",
      undefined,
      pkceChallenge(verifier),
    );
    expect(url.origin + url.pathname).toBe("https://www.klaviyo.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: ENV.KLAVIYO_CLIENT_ID,
      redirect_uri: "https://t.example/cb",
      state: "st",
      response_type: "code",
      scope: "accounts:read campaigns:read flows:read metrics:read",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    // Without a challenge Klaviyo would refuse the sign-in: never send one.
    expect(() => authorizeUrl("klaviyo", appFor("klaviyo"), "https://t.example/cb", "st")).toThrow(
      /PKCE/,
    );
  });

  it("finishes Klaviyo's sign-in with the verifier its start challenged", async () => {
    // As the start and callback routes each derive it: from the state's nonce and the secret.
    const nonce = newNonce();
    const url = authorizeUrl(
      "klaviyo",
      appFor("klaviyo"),
      "https://t.example/cb",
      "st",
      undefined,
      pkceChallenge(pkceVerifier(nonce, SECRET)),
    );
    const sent: Request[] = [];
    await exchangeCode(
      async (r) => {
        sent.push(r);
        return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600 });
      },
      "klaviyo",
      appFor("klaviyo"),
      "c",
      "https://t.example/cb",
      { codeVerifier: pkceVerifier(nonce, SECRET) },
    );
    const verifier = new URLSearchParams((await sent[0]?.text()) ?? "").get("code_verifier") ?? "";
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      url.searchParams.get("code_challenge"),
    );
  });

  it("derives each sign-in's PKCE verifier from its nonce and the server's secret", () => {
    const verifier = pkceVerifier("n".repeat(32), SECRET);
    // 43 to 128 characters of the unreserved set, as RFC 7636 asks.
    expect(verifier).toMatch(/^[\w-]{43,128}$/);
    expect(pkceVerifier("n".repeat(32), SECRET)).toBe(verifier);
    expect(pkceVerifier("m".repeat(32), SECRET)).not.toBe(verifier);
    expect(pkceVerifier("n".repeat(32), "another-secret-not-real")).not.toBe(verifier);
  });
});

describe("oauth state", () => {
  it("round-trips for the session, browser and time that started it", () => {
    const token = signState(state(), SECRET);
    expect(verifyState(token, SECRET, expect_)).toEqual(state());
  });

  it("round-trips with no brand, for a login added on Integrations, but never a bad brand id", () => {
    const { brandId: _none, ...rest } = state();
    expect(verifyState(signState(rest, SECRET), SECRET, expect_)).toEqual(rest);
    expect(() => signState(state({ brandId: "not-a-brand" }), SECRET)).toThrow();
  });

  it("is refused when tampered with, expired, or finished elsewhere", () => {
    const token = signState(state(), SECRET);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify(state({ brandId: "8d1c3f0e-5a7b-4c2d-9e6f-000000000000" })),
    ).toString("base64url");
    expect(verifyState(`${forged}.${sig}`, SECRET, expect_)).toBeNull();
    expect(verifyState(`${payload}.${sig}x`, SECRET, expect_)).toBeNull();
    expect(verifyState(token, "another-secret", expect_)).toBeNull();
    expect(
      verifyState(token, SECRET, { ...expect_, now: new Date(NOW.getTime() + 601_000) }),
    ).toBeNull();
    expect(verifyState(token, SECRET, { ...expect_, nonce: undefined })).toBeNull();
    expect(verifyState(token, SECRET, { ...expect_, nonce: "m".repeat(32) })).toBeNull();
    expect(verifyState(token, SECRET, { ...expect_, userId: "user-2" })).toBeNull();
    expect(verifyState(token, SECRET, { ...expect_, sessionId: "session-2" })).toBeNull();
    expect(verifyState("not-a-token", SECRET, expect_)).toBeNull();
  });

  it("names its nonce, so the callback can find that sign-in's cookie", () => {
    expect(claimedNonce(signState(state(), SECRET))).toBe("n".repeat(32));
    // Only a plausible nonce: it becomes part of a cookie name.
    const odd = Buffer.from(JSON.stringify({ nonce: "a; Path=/" })).toString("base64url");
    expect(claimedNonce(`${odd}.sig`)).toBeNull();
    expect(claimedNonce("garbage")).toBeNull();
  });

  it("works once", () => {
    const seen = nonceLedger();
    const nonce = newNonce();
    expect(nonce.length).toBeGreaterThanOrEqual(32);
    expect(seen(nonce, NOW.getTime() + 600_000, NOW.getTime())).toBe(true);
    expect(seen(nonce, NOW.getTime() + 600_000, NOW.getTime())).toBe(false);
  });
});

describe("shopify callbacks", () => {
  it("must carry Shopify's signature over the other parameters, as sent", () => {
    // As Shopify sends it: `host` is base64 with padding, which arrives encoded.
    const raw =
      "code=code-1&host=YWRtaW4uZXhhbXBsZQ%3D%3D&shop=example.myshopify.com&state=st&timestamp=1765108800";
    // Shopify signs the sorted, still-encoded parameters, written out here rather than rebuilt.
    const hmac = createHmac("sha256", ENV.BACKCAST_SHOPIFY_CLIENT_SECRET).update(raw).digest("hex");
    const params = new URLSearchParams(`state=st&hmac=${hmac}&${raw.replace("&state=st", "")}`);
    expect(params.get("host")).toBe("YWRtaW4uZXhhbXBsZQ==");
    expect(shopifyCallbackValid(params, ENV.BACKCAST_SHOPIFY_CLIENT_SECRET)).toBe(true);
    params.set("shop", "other.myshopify.com");
    expect(shopifyCallbackValid(params, ENV.BACKCAST_SHOPIFY_CLIENT_SECRET)).toBe(false);
    params.set("shop", "example.myshopify.com");
    params.delete("hmac");
    expect(shopifyCallbackValid(params, ENV.BACKCAST_SHOPIFY_CLIENT_SECRET)).toBe(false);
  });
});

describe("trading the code", () => {
  const replies = (...bodies: { status?: number; body: unknown }[]) => {
    const sent: Request[] = [];
    const http = async (r: Request) => {
      sent.push(r);
      const next = bodies.shift();
      return Response.json(next?.body ?? {}, { status: next?.status ?? 200 });
    };
    return { http, sent };
  };

  it("gives Google's refresh token in the shape the paste form takes", async () => {
    const { http, sent } = replies({ body: { access_token: "a", refresh_token: "r-not-real" } });
    const app = appFor("google-ads");
    const creds = await exchangeCode(http, "google-ads", app, "code-1", "https://t.example/cb", {});
    expect(creds).toEqual({
      credentials: {
        clientId: ENV.BACKCAST_GOOGLE_CLIENT_ID,
        clientSecret: ENV.BACKCAST_GOOGLE_CLIENT_SECRET,
        refreshToken: "r-not-real",
      },
      expiresAt: null,
    });
    // The secret goes in the POST body, never the URL.
    expect(sent[0]?.url).toBe("https://oauth2.googleapis.com/token");
    expect(await sent[0]?.text()).toContain("grant_type=authorization_code");
  });

  it("reads back the scopes Google says it granted", async () => {
    const { http } = replies({
      body: {
        refresh_token: "r-not-real",
        scope: "openid https://www.googleapis.com/auth/analytics.readonly",
      },
    });
    const granted = await exchangeCode(http, "ga4", appFor("ga4"), "c", "https://t.example/cb", {});
    expect(granted.scopes).toEqual([
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);
    expect(missingScopes("ga4", granted.scopes)).toEqual([]);
    // Unticked on the consent screen: GA4's scope is missing, and openid never counts.
    expect(missingScopes("ga4", ["openid"])).toEqual([
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);
    expect(missingScopes("youtube", ["https://www.googleapis.com/auth/youtube.readonly"])).toEqual([
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ]);
    // Google didn't say: nothing to hold against it.
    expect(missingScopes("ga4", undefined)).toEqual([]);
  });

  it("trades Meta's short-lived token for a long-lived one", async () => {
    const { http, sent } = replies(
      { body: { access_token: "short" } },
      { body: { access_token: "long-not-real" } },
    );
    const creds = await exchangeCode(
      http,
      "meta-ads",
      appFor("meta-ads"),
      "c",
      "https://t.example/cb",
      {},
    );
    expect(creds.credentials).toEqual({
      accessToken: "long-not-real",
      appSecret: ENV.BACKCAST_META_APP_SECRET,
    });
    expect(await sent[1]?.text()).toContain("grant_type=fb_exchange_token");
    expect(sent.every((r) => !r.url.includes("secret"))).toBe(true);
  });

  it("trades a TikTok account holder's code for a day's token, a year's refresh token and the account", async () => {
    const { http, sent } = replies({
      body: {
        code: 0,
        message: "OK",
        data: {
          access_token: "tt-access-not-real",
          expires_in: 86400,
          refresh_token: "tt-refresh-not-real",
          refresh_token_expires_in: 31536000,
          open_id: "-000aDemoOpenIdForTests0000000001",
        },
      },
    });
    const app = appFor("tiktok");
    const granted = await exchangeCode(
      http,
      "tiktok",
      app,
      "c-1",
      "https://t.example/api/connect/callback/tiktok-account/",
      {},
      () => NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        appId: ENV.TIKTOK_APP_ID,
        appSecret: ENV.TIKTOK_APP_SECRET,
        refreshToken: "tt-refresh-not-real",
        accessToken: "tt-access-not-real",
        openId: "-000aDemoOpenIdForTests0000000001",
      },
      expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
    });
    expect(sent[0]?.url).toBe(
      "https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/token/",
    );
    // A refusal is never saved as a login, and never echoed.
    const refused = replies({ body: { code: 40002, message: "auth_code is invalid", data: {} } });
    const error = await exchangeCode(
      refused.http,
      "tiktok",
      app,
      "c",
      "https://t.example/",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(String(error)).not.toContain("auth_code is invalid");
  });

  it("trades TikTok's auth code in a JSON body, and reads its outcome from the body", async () => {
    const { http, sent } = replies({
      body: { code: 0, message: "OK", data: { access_token: "tiktok-token-not-real" } },
    });
    const app = appFor("tiktok-ads");
    const granted = await exchangeCode(http, "tiktok-ads", app, "c-1", "https://t.example/cb", {});
    expect(granted.credentials).toEqual({
      accessToken: "tiktok-token-not-real",
      appId: ENV.TIKTOK_APP_ID,
      appSecret: ENV.TIKTOK_APP_SECRET,
    });
    expect(sent[0]?.url).toBe("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/");
    expect(JSON.parse((await sent[0]?.text()) ?? "")).toEqual({
      app_id: ENV.TIKTOK_APP_ID,
      secret: ENV.TIKTOK_APP_SECRET,
      auth_code: "c-1",
    });
    // A refusal comes as HTTP 200 with a code: never saved as a login, never echoed.
    const refused = replies({ body: { code: 40002, message: "auth_code is invalid", data: {} } });
    const error = await exchangeCode(
      refused.http,
      "tiktok-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("TikTok sent no access token");
  });

  it("trades Microsoft's code for a refresh token, with the app's developer token", async () => {
    const { http, sent } = replies({
      body: {
        token_type: "Bearer",
        access_token: "microsoft-access-not-real",
        expires_in: 3599,
        refresh_token: "microsoft-refresh-not-real",
      },
    });
    const app = appFor("microsoft-ads");
    expect(
      await exchangeCode(http, "microsoft-ads", app, "c-1", "https://t.example/cb", {}),
    ).toEqual({
      credentials: {
        clientId: ENV.MICROSOFT_CLIENT_ID,
        clientSecret: ENV.MICROSOFT_CLIENT_SECRET,
        developerToken: ENV.MICROSOFT_DEVELOPER_TOKEN,
        refreshToken: "microsoft-refresh-not-real",
      },
      expiresAt: null,
    });
    expect(sent[0]?.url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("scope")).toBe("https://ads.microsoft.com/msads.manage offline_access");
    // Without offline_access granted, there's no refresh token: not a login worth saving.
    const short = replies({ body: { access_token: "a", expires_in: 3599 } });
    const error = await exchangeCode(
      short.http,
      "microsoft-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Microsoft sent no refresh token");
    const { developerToken: _, ...noToken } = app;
    const missing = await exchangeCode(
      replies().http,
      "microsoft-ads",
      noToken,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(missing).toBeInstanceOf(TokenExchangeError);
  });

  it("trades LinkedIn's code for a refresh token, and refuses a grant without one", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "linkedin-access-not-real",
        expires_in: 5_184_000,
        refresh_token: "linkedin-refresh-not-real",
        refresh_token_expires_in: 31_536_000,
      },
    });
    const app = appFor("linkedin-ads");
    expect(
      await exchangeCode(http, "linkedin-ads", app, "c-1", "https://t.example/cb", {}),
    ).toEqual({
      credentials: {
        clientId: ENV.LINKEDIN_CLIENT_ID,
        clientSecret: ENV.LINKEDIN_CLIENT_SECRET,
        refreshToken: "linkedin-refresh-not-real",
      },
      expiresAt: null,
    });
    expect(sent[0]?.url).toBe("https://www.linkedin.com/oauth/v2/accessToken");
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("c-1");
    // An app LinkedIn doesn't allow refresh gets a 60-day token only: not a login worth saving.
    const short = replies({ body: { access_token: "a", expires_in: 5_184_000 } });
    const error = await exchangeCode(
      short.http,
      "linkedin-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("LinkedIn sent no refresh token");
  });

  it("trades Pinterest's code with the app's Basic header for both tokens", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "pinterest-access-not-real",
        refresh_token: "pinterest-refresh-not-real",
        response_type: "authorization_code",
        token_type: "bearer",
        expires_in: 2_592_000,
        refresh_token_expires_in: 5_184_000,
        scope: "ads:read,user_accounts:read",
      },
    });
    const app = appFor("pinterest-ads");
    const granted = await exchangeCode(
      http,
      "pinterest-ads",
      app,
      "c-1",
      "https://t.example/cb",
      {},
      () => NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.PINTEREST_APP_ID,
        clientSecret: ENV.PINTEREST_APP_SECRET,
        refreshToken: "pinterest-refresh-not-real",
        accessToken: "pinterest-access-not-real",
      },
      expiresAt: "2027-01-06T12:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://api.pinterest.com/v5/oauth/token");
    expect(sent[0]?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from(`${ENV.PINTEREST_APP_ID}:${ENV.PINTEREST_APP_SECRET}`).toString("base64")}`,
    );
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "authorization_code",
      code: "c-1",
      redirect_uri: "https://t.example/cb",
      continuous_refresh: "true",
    });
    // The secret never goes in the body.
    expect(body.has("client_secret")).toBe(false);

    const short = replies({ body: { access_token: "a", expires_in: 2_592_000 } });
    const error = await exchangeCode(
      short.http,
      "pinterest-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Pinterest sent no refresh token");
  });

  it("trades Amazon's code at the region's token host, keeping the region", async () => {
    const reply = {
      body: {
        access_token: "amazon-access-not-real",
        refresh_token: "amazon-refresh-not-real",
        token_type: "bearer",
        expires_in: 3600,
      },
    };
    const app = appFor("amazon-ads");
    for (const [region, host] of [
      [undefined, "https://api.amazon.com/auth/o2/token"],
      ["EU", "https://api.amazon.co.uk/auth/o2/token"],
      ["FE", "https://api.amazon.co.jp/auth/o2/token"],
    ] as const) {
      const { http, sent } = replies(reply);
      const granted = await exchangeCode(
        http,
        "amazon-ads",
        app,
        "c-1",
        "https://t.example/cb",
        region ? { region } : {},
        () => NOW.getTime(),
      );
      expect(granted).toEqual({
        credentials: {
          clientId: ENV.AMAZON_CLIENT_ID,
          clientSecret: ENV.AMAZON_CLIENT_SECRET,
          refreshToken: "amazon-refresh-not-real",
          accessToken: "amazon-access-not-real",
          region: region ?? "NA",
        },
        expiresAt: "2026-12-07T13:00:00.000Z",
      });
      expect(sent[0]?.url).toBe(host);
      expect(Object.fromEntries(new URLSearchParams((await sent[0]?.text()) ?? ""))).toEqual({
        client_id: ENV.AMAZON_CLIENT_ID,
        client_secret: ENV.AMAZON_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: "c-1",
        redirect_uri: "https://t.example/cb",
      });
    }
    const short = replies({ body: { access_token: "a", expires_in: 3600 } });
    const error = await exchangeCode(
      short.http,
      "amazon-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Amazon sent no refresh token");
  });

  it("trades Snapchat's code, the app's ID and secret in the form, for both tokens", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "snapchat-access-not-real",
        refresh_token: "snapchat-refresh-not-real",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "snapchat-marketing-api",
      },
    });
    const app = appFor("snapchat-ads");
    const granted = await exchangeCode(
      http,
      "snapchat-ads",
      app,
      "c-1",
      "https://t.example/cb",
      {},
      () => NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.SNAPCHAT_CLIENT_ID,
        clientSecret: ENV.SNAPCHAT_CLIENT_SECRET,
        refreshToken: "snapchat-refresh-not-real",
        accessToken: "snapchat-access-not-real",
      },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://accounts.snapchat.com/login/oauth2/access_token");
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      client_id: ENV.SNAPCHAT_CLIENT_ID,
      client_secret: ENV.SNAPCHAT_CLIENT_SECRET,
      grant_type: "authorization_code",
      code: "c-1",
      redirect_uri: "https://t.example/cb",
    });

    const short = replies({ body: { access_token: "a", expires_in: 3600 } });
    const error = await exchangeCode(
      short.http,
      "snapchat-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Snapchat sent no refresh token");
  });

  it("trades Reddit's code with the app's Basic header and a User-Agent, for both tokens", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "reddit-access-not-real",
        refresh_token: "reddit-refresh-not-real",
        token_type: "bearer",
        expires_in: 3600,
        scope: "adsread",
      },
    });
    const app = appFor("reddit-ads");
    const granted = await exchangeCode(
      http,
      "reddit-ads",
      app,
      "c-1",
      "https://t.example/cb",
      {},
      () => NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.REDDIT_CLIENT_ID,
        clientSecret: ENV.REDDIT_CLIENT_SECRET,
        refreshToken: "reddit-refresh-not-real",
        accessToken: "reddit-access-not-real",
      },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://www.reddit.com/api/v1/access_token");
    expect(sent[0]?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from(`${ENV.REDDIT_CLIENT_ID}:${ENV.REDDIT_CLIENT_SECRET}`).toString("base64")}`,
    );
    expect(sent[0]?.headers.get("user-agent")).toMatch(/^backcast:/);
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "authorization_code",
      code: "c-1",
      redirect_uri: "https://t.example/cb",
    });

    const short = replies({ body: { access_token: "a", expires_in: 3600 } });
    const error = await exchangeCode(
      short.http,
      "reddit-ads",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Reddit sent no refresh token");
  });

  it("trades AdRoll's code with the app's ID and secret in the form, for both tokens", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "adroll-access-not-real",
        refresh_token: "adroll-refresh-not-real",
        token_type: "Bearer",
        expires_in: 86400,
      },
    });
    const app = appFor("adroll");
    const granted = await exchangeCode(http, "adroll", app, "c-1", "https://t.example/cb", {}, () =>
      NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.ADROLL_CLIENT_ID,
        clientSecret: ENV.ADROLL_CLIENT_SECRET,
        refreshToken: "adroll-refresh-not-real",
        accessToken: "adroll-access-not-real",
      },
      expiresAt: "2026-12-08T12:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://services.adroll.com/auth/token");
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      client_id: ENV.ADROLL_CLIENT_ID,
      client_secret: ENV.ADROLL_CLIENT_SECRET,
      code: "c-1",
      redirect_uri: "https://t.example/cb",
      grant_type: "authorization_code",
    });

    const short = replies({ body: { access_token: "a", expires_in: 86400 } });
    const error = await exchangeCode(
      short.http,
      "adroll",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("AdRoll sent no refresh token");
  });

  it("trades Criteo's code with the app's ID and secret in the form, for both tokens", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "criteo-access-not-real",
        refresh_token: "criteo-refresh-not-real",
        token_type: "Bearer",
        expires_in: 900,
      },
    });
    const app = appFor("criteo");
    const granted = await exchangeCode(http, "criteo", app, "c-1", "https://t.example/cb", {}, () =>
      NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.CRITEO_CLIENT_ID,
        clientSecret: ENV.CRITEO_CLIENT_SECRET,
        refreshToken: "criteo-refresh-not-real",
        accessToken: "criteo-access-not-real",
      },
      expiresAt: "2026-12-07T12:15:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://api.criteo.com/oauth2/token");
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      client_id: ENV.CRITEO_CLIENT_ID,
      client_secret: ENV.CRITEO_CLIENT_SECRET,
      code: "c-1",
      redirect_uri: "https://t.example/cb",
      grant_type: "authorization_code",
    });

    const short = replies({ body: { access_token: "a", expires_in: 900 } });
    const error = await exchangeCode(
      short.http,
      "criteo",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("Criteo sent no refresh token");
  });

  it("trades Klaviyo's code with the app's Basic header and the PKCE verifier", async () => {
    const { http, sent } = replies({
      body: {
        access_token: "klaviyo-access-not-real",
        refresh_token: "klaviyo-refresh-not-real",
        expires_in: 3600,
        token_type: "Bearer",
      },
    });
    const app = appFor("klaviyo");
    const granted = await exchangeCode(
      http,
      "klaviyo",
      app,
      "c-1",
      "https://t.example/cb",
      { codeVerifier: "v".repeat(43) },
      () => NOW.getTime(),
    );
    expect(granted).toEqual({
      credentials: {
        clientId: ENV.KLAVIYO_CLIENT_ID,
        clientSecret: ENV.KLAVIYO_CLIENT_SECRET,
        refreshToken: "klaviyo-refresh-not-real",
        accessToken: "klaviyo-access-not-real",
      },
      expiresAt: "2026-12-07T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://a.klaviyo.com/oauth/token");
    expect(sent[0]?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from(`${ENV.KLAVIYO_CLIENT_ID}:${ENV.KLAVIYO_CLIENT_SECRET}`).toString("base64")}`,
    );
    const body = new URLSearchParams((await sent[0]?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "authorization_code",
      code: "c-1",
      code_verifier: "v".repeat(43),
      redirect_uri: "https://t.example/cb",
    });
    // The secret never goes in the body.
    expect(body.has("client_secret")).toBe(false);

    const refused = replies({ status: 400, body: { error: "invalid_grant" } });
    const error = await exchangeCode(refused.http, "klaviyo", app, "c", "https://t.example/cb", {
      codeVerifier: "v".repeat(43),
    }).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("a.klaviyo.com returned 400");
    const noVerifier = await exchangeCode(
      http,
      "klaviyo",
      app,
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(noVerifier).toBeInstanceOf(TokenExchangeError);
  });

  it("asks the shop for an expiring token, and says only the status when refused", async () => {
    // Shopify's documented answer to an exchange with expiring=1, tokens replaced.
    const { http, sent } = replies({
      body: {
        access_token: "shop-token-not-real",
        expires_in: 3600,
        refresh_token: "shop-refresh-not-real",
        refresh_token_expires_in: 7776000,
        scope: "read_orders,read_all_orders",
      },
    });
    const app = appFor("shopify");
    const now = () => Date.parse("2026-12-10T12:00:00Z");
    expect(
      await exchangeCode(
        http,
        "shopify",
        app,
        "c",
        "https://t.example/cb",
        { shop: "example.myshopify.com" },
        now,
      ),
    ).toEqual({
      credentials: {
        shop: "example.myshopify.com",
        accessToken: "shop-token-not-real",
        refreshToken: "shop-refresh-not-real",
        refreshTokenExpiresAt: "2027-03-10T12:00:00.000Z",
      },
      expiresAt: "2026-12-10T13:00:00.000Z",
    });
    expect(sent[0]?.url).toBe("https://example.myshopify.com/admin/oauth/access_token");
    expect(Object.fromEntries(new URLSearchParams(await sent[0]?.text()))).toEqual({
      client_id: ENV.BACKCAST_SHOPIFY_CLIENT_ID,
      client_secret: ENV.BACKCAST_SHOPIFY_CLIENT_SECRET,
      code: "c",
      expiring: "1",
    });
    // A token that never expires isn't what was asked for: the app is set up wrong.
    const forever = replies({
      body: { access_token: "shop-token-not-real", scope: "read_orders" },
    });
    const notExpiring = await exchangeCode(
      forever.http,
      "shopify",
      app,
      "c",
      "https://t.example/cb",
      {
        shop: "example.myshopify.com",
      },
    ).catch((e) => e);
    expect(notExpiring).toBeInstanceOf(TokenExchangeError);
    expect(notExpiring.message).not.toContain("shop-token");
    const refused = replies({ status: 400, body: { error: "invalid_grant", secret: "x" } });
    const error = await exchangeCode(
      refused.http,
      "ga4",
      appFor("ga4"),
      "c",
      "https://t.example/cb",
      {},
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect(error.message).toBe("oauth2.googleapis.com returned 400");
  });
});
