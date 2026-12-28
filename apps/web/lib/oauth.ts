// Signing in with Google, Meta, Shopify, TikTok, LinkedIn, Pinterest, Snapchat, Reddit, Amazon, Criteo, AdRoll, Klaviyo or Microsoft to add a login: the authorization code flow, through one
// of the workspace's own apps or, for Google, the server's client from the environment
// (lib/sign-in-apps.ts). Shown only where one is set up.
// The `state` is signed, expires in ten minutes, is bound to the person's session, workspace and
// client, and pairs with a one-time nonce in a cookie, so it works once, in the browser that
// started it. Scopes are read-only. Klaviyo also requires PKCE: its verifier is derived from the
// state's nonce with the server's secret, so nothing more is stored and only this server can
// finish the sign-in.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import {
  AUTHORIZE_URL as ADROLL_AUTHORIZE_URL,
  SCOPE as ADROLL_SCOPE,
  TOKEN_URL as ADROLL_TOKEN_URL,
} from "@backcast/connector-adroll";
import {
  REGION_NAMES as AMAZON_REGIONS,
  REGIONS as AMAZON_HOSTS,
  SCOPES as AMAZON_SCOPES,
  type Region as AmazonRegion,
} from "@backcast/connector-amazon-ads";
import {
  AUTHORIZE_URL as CRITEO_AUTHORIZE_URL,
  TOKEN_URL as CRITEO_TOKEN_URL,
} from "@backcast/connector-criteo";
import { ORGANIC_SCOPES } from "@backcast/connector-facebook-pages";
import { PAGE_SCOPES as LINKEDIN_PAGE_SCOPES } from "@backcast/connector-linkedin-pages";
import {
  ACCOUNT_SCOPES as TIKTOK_ACCOUNT_SCOPES,
  AUTHORIZE_URL as TIKTOK_ACCOUNT_AUTHORIZE_URL,
  exchangeAuthCode as tiktokAccountToken,
} from "@backcast/connector-tiktok";
import { TOKEN_URL as KLAVIYO_TOKEN_URL } from "@backcast/connector-klaviyo";
import {
  AUTHORIZE_URL as MICROSOFT_AUTHORIZE_URL,
  SCOPES as MICROSOFT_SCOPES,
  TOKEN_URL as MICROSOFT_TOKEN_URL,
} from "@backcast/connector-microsoft-ads";
import {
  basicAuth as pinterestBasicAuth,
  TOKEN_URL as PINTEREST_TOKEN_URL,
} from "@backcast/connector-pinterest-ads";
import {
  AUTHORIZE_URL as REDDIT_AUTHORIZE_URL,
  basicAuth as redditBasicAuth,
  SCOPE as REDDIT_SCOPE,
  TOKEN_URL as REDDIT_TOKEN_URL,
  USER_AGENT as REDDIT_USER_AGENT,
} from "@backcast/connector-reddit-ads";
import { expiringToken } from "@backcast/connector-shopify";
import {
  AUTHORIZE_URL as SNAPCHAT_AUTHORIZE_URL,
  SCOPE as SNAPCHAT_SCOPE,
  TOKEN_URL as SNAPCHAT_TOKEN_URL,
} from "@backcast/connector-snapchat-ads";
import { SHOP_DOMAIN } from "@backcast/db";
import { z } from "zod";

export type OAuthFamily =
  | "google"
  | "meta"
  | "shopify"
  | "tiktok"
  | "tiktok-account"
  | "linkedin"
  | "pinterest"
  | "snapchat"
  | "reddit"
  | "amazon"
  | "criteo"
  | "adroll"
  | "klaviyo"
  | "microsoft";

export { AMAZON_REGIONS, type AmazonRegion };

/**
 * The workspace app kind a family signs in through: its own name, except a TikTok account holder's
 * login (ADR 0050), which signs in through the same TikTok app as the advertiser login.
 */
export function appKindOf(family: OAuthFamily): Exclude<OAuthFamily, "tiktok-account"> {
  return family === "tiktok-account" ? "tiktok" : family;
}

/**
 * Where a family's sign-in comes back to. A TikTok account holder's redirect URL must end in `/`
 * (ADR 0050); the route answers without it, so the request is redirected there, query and all.
 */
export function callbackPath(family: OAuthFamily): string {
  return `/api/connect/callback/${family}${family === "tiktok-account" ? "/" : ""}`;
}

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
  /** Microsoft Advertising's developer token, sealed with a Microsoft app's secret. */
  developerToken?: string;
}

/** An app ready to sign in with: its credentials and the platform's scopes. */
export type SignInApp = OAuthApp & {
  family: OAuthFamily;
  scopes: readonly string[];
  /** The workspace app it came from; null for the server's own Google client. */
  appId: string | null;
};

interface ProviderOAuth {
  family: OAuthFamily;
  /** The narrowest scopes each platform offers (read-only, except Google Ads, which has none), and openid where the connector keys logins by the Google account. */
  scopes: readonly string[];
  /** Why the sign-in asks for more than read access, shown under its button. */
  fullAccessReason?: string;
}

/** What every Meta sign-in asks for: ads_read, and the Page and Instagram scopes (ADR 0046). */
export const META_SCOPES: readonly string[] = ["ads_read", ...ORGANIC_SCOPES];

export const OAUTH_PROVIDERS: Readonly<Record<string, ProviderOAuth>> = {
  "google-ads": {
    family: "google",
    scopes: ["openid", "https://www.googleapis.com/auth/adwords"],
    fullAccessReason:
      "Google Ads has no read-only permission, so it asks for full access to Ads but never changes anything.",
  },
  ga4: {
    family: "google",
    scopes: ["openid", "https://www.googleapis.com/auth/analytics.readonly"],
  },
  gsc: {
    family: "google",
    scopes: ["openid", "https://www.googleapis.com/auth/webmasters.readonly"],
  },
  "merchant-center": {
    family: "google",
    scopes: ["openid", "https://www.googleapis.com/auth/content"],
    fullAccessReason:
      "The Merchant API has no read-only permission, so it asks for full access to Merchant Center but never changes anything.",
  },
  // A YouTube grant is one channel, picked on Google's consent screen (a Brand Account's).
  youtube: {
    family: "google",
    scopes: [
      "openid",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ],
  },
  sheets: {
    family: "google",
    scopes: ["openid", "https://www.googleapis.com/auth/spreadsheets.readonly"],
  },
  // One Meta login for ads and organic (ADR 0046): every Meta sign-in asks for Page and Instagram
  // insights beside ads_read, and business_management lists the Pages a portfolio assigns.
  "meta-ads": { family: "meta", scopes: META_SCOPES },
  "facebook-pages": { family: "meta", scopes: META_SCOPES },
  instagram: { family: "meta", scopes: META_SCOPES },
  // TikTok fixes an app's permissions when the app is made, and its sign-in takes no scopes: the
  // app should have only Ad Account Management (read) and Reporting.
  "tiktok-ads": { family: "tiktok", scopes: [] },
  // Organic TikTok (ADR 0050): the account holder's own sign-in, through the same app once its
  // "TikTok Accounts" permission is on, asking only to read the account, its insights and posts.
  tiktok: { family: "tiktok-account", scopes: TIKTOK_ACCOUNT_SCOPES },
  // LinkedIn's ad scopes are read-only; r_basicprofile names the member, which keys the login.
  "linkedin-ads": { family: "linkedin", scopes: ["r_ads", "r_ads_reporting", "r_basicprofile"] },
  // LinkedIn Pages signs in through an app with the Community Management API (ADR 0022). Follower
  // statistics come only with the page admin scope, which LinkedIn offers read-write only.
  "linkedin-pages": {
    family: "linkedin",
    scopes: LINKEDIN_PAGE_SCOPES,
    fullAccessReason:
      "LinkedIn has no read-only permission for a page's follower statistics, so it asks for page admin access but never changes anything.",
  },
  // Pinterest's ad scope is read-only; user_accounts:read names the user, which keys the login.
  "pinterest-ads": { family: "pinterest", scopes: ["ads:read", "user_accounts:read"] },
  // Organic Pinterest (ADR 0050) asks for the same: user_accounts:read reads a profile's analytics,
  // and ads:read lists the ad accounts whose owners it can read.
  pinterest: { family: "pinterest", scopes: ["ads:read", "user_accounts:read"] },
  // Snap has one scope for the Marketing API; reading is all Backcast does with it.
  "snapchat-ads": { family: "snapchat", scopes: [SNAPCHAT_SCOPE] },
  // Reddit's read-only ads scope; it also reads the user's id, which keys the login.
  "reddit-ads": { family: "reddit", scopes: [REDDIT_SCOPE] },
  // The Ads API's one permission, and profile:user_id, which keys the login.
  "amazon-ads": {
    family: "amazon",
    scopes: AMAZON_SCOPES,
    fullAccessReason:
      "Amazon Ads has no read-only permission, so it asks for access to manage campaigns but never changes anything.",
  },
  // Criteo sets an app's scopes on the app itself (Analytics, read); its consent takes none.
  criteo: { family: "criteo", scopes: [] },
  // AdRoll has one scope, `all`: every resource the person can reach.
  adroll: { family: "adroll", scopes: [ADROLL_SCOPE] },
  shopify: { family: "shopify", scopes: ["read_orders", "read_all_orders"] },
  // What the connector reads: the account, campaigns, flows, and the metric conversions count on.
  klaviyo: {
    family: "klaviyo",
    scopes: ["accounts:read", "campaigns:read", "flows:read", "metrics:read"],
  },
  // Microsoft Advertising's one scope, and offline_access for a refresh token.
  "microsoft-ads": {
    family: "microsoft",
    scopes: MICROSOFT_SCOPES,
    fullAccessReason:
      "Microsoft Advertising has no read-only permission, so it asks for access to manage your accounts but never changes anything.",
  },
};

/** The Google products Backcast has connectors for, in the order "Connect Google" lists them. */
export const GOOGLE_PRODUCTS: readonly string[] = [
  "ga4",
  "gsc",
  "google-ads",
  "youtube",
  "merchant-center",
  "sheets",
];

/**
 * The products named, as Google products, once each in the chooser's order; empty when any isn't
 * one, so a tampered request starts nothing.
 */
export function googleProducts(named: readonly string[]): string[] {
  if (named.some((p) => !GOOGLE_PRODUCTS.includes(p))) return [];
  return GOOGLE_PRODUCTS.filter((p) => named.includes(p));
}

/** Every scope the products need, for one Google sign-in: openid first, each scope once. */
export function googleScopes(products: readonly string[]): string[] {
  return [...new Set(["openid", ...products.flatMap((p) => OAUTH_PROVIDERS[p]?.scopes ?? [])])];
}

/** The operator's Google OAuth client, from the environment, or null when it isn't set. */
export function googleClient(
  env: Record<string, string | undefined> = process.env,
): OAuthApp | null {
  const clientId = env.BACKCAST_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.BACKCAST_GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const STATE_TTL_SECONDS = 600;

export const oauthState = z.object({
  provider: z.string(),
  workspaceSlug: z.string(),
  /** The brand being connected; absent for a login added on Integrations, mapped to brands after. */
  brandId: z.uuid().optional(),
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  nonce: z.string().min(16),
  /** Unix seconds. */
  expires: z.number().int(),
  shop: z.string().optional(),
  /** Where an Amazon sign-in happens: Login with Amazon grants, and refreshes, per region. */
  region: z.enum(AMAZON_REGIONS).optional(),
  /** The custom domain it started on (ADR 0063), to go back to; absent for the usual address. */
  from: z.string().max(253).optional(),
  /** The workspace app signed in through; absent for the server's own Google client. */
  app: z.uuid().optional(),
  /**
   * Several Google products chosen for one sign-in ("Connect Google"), `provider` being the first.
   * Absent for a sign-in to one product.
   */
  products: z.array(z.string()).min(1).max(12).optional(),
});
export type OAuthState = z.infer<typeof oauthState>;

function stateKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "backcast:oauth-state:v1", 32));
}

const mac = (secret: string, payload: string) =>
  createHmac("sha256", stateKey(secret)).update(payload).digest("base64url");

/** A fresh nonce for the state and its cookie. */
export function newNonce(): string {
  return randomBytes(24).toString("base64url");
}

export function signState(state: OAuthState, secret: string): string {
  const payload = Buffer.from(JSON.stringify(oauthState.parse(state))).toString("base64url");
  return `${payload}.${mac(secret, payload)}`;
}

/**
 * The state, if its signature holds, it hasn't expired, it pairs with the cookie's nonce, and the
 * same session that started it is finishing it. Null otherwise: the caller says only that sign-in
 * failed.
 */
export function verifyState(
  token: string,
  secret: string,
  expect: { nonce: string | undefined; userId: string; sessionId: string; now: Date },
): OAuthState | null {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const want = Buffer.from(mac(secret, payload));
  const got = Buffer.from(signature);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let parsed: OAuthState;
  try {
    parsed = oauthState.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  } catch {
    return null;
  }
  if (parsed.expires * 1000 < expect.now.getTime()) return null;
  if (!expect.nonce || !safeEqual(parsed.nonce, expect.nonce)) return null;
  if (parsed.userId !== expect.userId || parsed.sessionId !== expect.sessionId) return null;
  return parsed;
}

/**
 * Remembers nonces already used until their state would have expired anyway. The callback also
 * clears the cookie, so this only stops the same browser replaying a callback URL.
 */
export function nonceLedger(): (nonce: string, expiresMs: number, now?: number) => boolean {
  const used = new Map<string, number>();
  return (nonce, expiresMs, now = Date.now()) => {
    for (const [n, until] of used) if (until < now) used.delete(n);
    if (used.has(nonce)) return false;
    used.set(nonce, expiresMs);
    return true;
  };
}

/**
 * The nonce a state claims, read before it's verified, only to find the cookie to check it with.
 * verifyState still checks the signature and that the cookie's nonce matches.
 */
export function claimedNonce(token: string): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"),
    );
    const nonce = (payload as { nonce?: unknown }).nonce;
    return typeof nonce === "string" && /^[\w-]{32,64}$/.test(nonce) ? nonce : null;
  } catch {
    return null;
  }
}

/**
 * The PKCE code verifier for a sign-in, from its state's nonce: 43 characters of base64url, which
 * no one without the server's secret can work out from the state Klaviyo sees.
 */
export function pkceVerifier(nonce: string, secret: string): string {
  const key = hkdfSync("sha256", secret, Buffer.alloc(0), "backcast:oauth-pkce:v1", 32);
  return createHmac("sha256", Buffer.from(key)).update(nonce).digest("base64url");
}

/** The S256 challenge for a verifier, sent with the authorization request. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const META_VERSION = "v26.0";
export { SHOP_DOMAIN };

/** Where to send the person to approve access. */
export function authorizeUrl(
  provider: string,
  app: Pick<SignInApp, "clientId" | "family" | "scopes">,
  redirectUri: string,
  state: string,
  shop?: string,
  /** The PKCE challenge, which Klaviyo requires. */
  codeChallenge?: string,
  /** Where an Amazon sign-in happens; North America unless said. */
  region: AmazonRegion = "NA",
): URL {
  const params = {
    client_id: app.clientId,
    redirect_uri: redirectUri,
    state,
  };
  if (app.family === "amazon") {
    const url = new URL(AMAZON_HOSTS[region].authorize);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
    }).toString();
    return url;
  }
  if (app.family === "google") {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
      // A refresh token, every time: without prompt=consent Google sends one only the first time.
      access_type: "offline",
      prompt: "consent",
      // Incremental authorization: the grant adds these scopes to what this Google account already
      // gave this client, so a product added later extends the same grant.
      include_granted_scopes: "true",
    }).toString();
    return url;
  }
  if (app.family === "meta") {
    const url = new URL(`https://www.facebook.com/${META_VERSION}/dialog/oauth`);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(","),
    }).toString();
    return url;
  }
  if (app.family === "tiktok") {
    // TikTok's own names: app_id rather than client_id, and no scope or response_type.
    const url = new URL("https://business-api.tiktok.com/portal/auth");
    url.search = new URLSearchParams({
      app_id: app.clientId,
      state,
      redirect_uri: redirectUri,
    }).toString();
    return url;
  }
  if (app.family === "tiktok-account") {
    // TikTok's account holder sign-in: the app id as client_key, scopes comma-separated.
    const url = new URL(TIKTOK_ACCOUNT_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_key: app.clientId,
      scope: app.scopes.join(","),
      response_type: "code",
      redirect_uri: redirectUri,
      state,
    }).toString();
    return url;
  }
  if (app.family === "linkedin") {
    const url = new URL(LINKEDIN_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
    }).toString();
    return url;
  }
  if (app.family === "microsoft") {
    const url = new URL(MICROSOFT_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      response_mode: "query",
      scope: app.scopes.join(" "),
      // Many people have both a work and a personal Microsoft account: let them pick.
      prompt: "select_account",
    }).toString();
    return url;
  }
  if (app.family === "snapchat") {
    const url = new URL(SNAPCHAT_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
    }).toString();
    return url;
  }
  if (app.family === "adroll") {
    const url = new URL(ADROLL_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
    }).toString();
    return url;
  }
  if (app.family === "criteo") {
    const url = new URL(CRITEO_AUTHORIZE_URL);
    url.search = new URLSearchParams({ ...params, response_type: "code" }).toString();
    return url;
  }
  if (app.family === "reddit") {
    const url = new URL(REDDIT_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      // A permanent grant brings a refresh token; a temporary one lasts an hour.
      duration: "permanent",
      scope: app.scopes.join(" "),
    }).toString();
    return url;
  }
  if (app.family === "pinterest") {
    const url = new URL(PINTEREST_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      // Pinterest takes its scopes comma-separated.
      scope: app.scopes.join(","),
    }).toString();
    return url;
  }
  if (app.family === "klaviyo") {
    if (!codeChallenge) throw new Error(`${provider}: a PKCE challenge is needed`);
    const url = new URL(KLAVIYO_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
      code_challenge_method: "S256",
      code_challenge: codeChallenge,
    }).toString();
    return url;
  }
  if (!shop || !SHOP_DOMAIN.test(shop)) throw new Error(`${provider}: a shop domain is needed`);
  const url = new URL(`https://${shop}/admin/oauth/authorize`);
  url.search = new URLSearchParams({ ...params, scope: app.scopes.join(",") }).toString();
  return url;
}

/**
 * Shopify signs its callback's query with the app's secret: every parameter but `hmac`, sorted,
 * as `key=value` joined by `&`.
 */
export function shopifyCallbackValid(query: URLSearchParams, clientSecret: string): boolean {
  const hmac = query.get("hmac");
  if (!hmac) return false;
  // Signed as Shopify's own library checks it: the other parameters sorted by name, then
  // form-encoded again (so `host`'s base64 padding is %3D, as sent).
  const message = new URLSearchParams(
    [...query.entries()]
      .filter(([k]) => k !== "hmac" && k !== "signature")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ).toString();
  const want = createHmac("sha256", clientSecret).update(message).digest("hex");
  return safeEqual(want, hmac);
}

/** Thrown when the platform won't trade the code. The message never holds a token or secret. */
export class TokenExchangeError extends Error {
  override readonly name = "TokenExchangeError";
}

type Http = (request: Request) => Promise<Response>;

async function postForm(http: Http, url: string, body: Record<string, string>): Promise<unknown> {
  const res = await http(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!res.ok) throw new TokenExchangeError(`${new URL(url).host} returned ${res.status}`);
  return res.json();
}

export const KLAVIYO_AUTHORIZE_URL = "https://www.klaviyo.com/oauth/authorize";

/**
 * Klaviyo's code exchange: the app's ID and secret in a Basic header, and the PKCE verifier. An
 * install's access token lasts an hour, and its refresh token until the app is uninstalled or goes
 * unused for 90 days.
 */
async function klaviyoToken(
  http: Http,
  app: OAuthApp,
  code: string,
  redirectUri: string,
  codeVerifier: string,
  now: () => number,
): Promise<Granted> {
  const basic = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64");
  const res = await http(
    new Request(KLAVIYO_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      }).toString(),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!res.ok) {
    throw new TokenExchangeError(`${new URL(KLAVIYO_TOKEN_URL).host} returned ${res.status}`);
  }
  const body = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1),
      expires_in: z.number().positive(),
    })
    .safeParse(await res.json().catch(() => null));
  if (!body.success) throw new TokenExchangeError("Klaviyo sent no refresh token");
  return {
    credentials: {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      refreshToken: body.data.refresh_token,
      accessToken: body.data.access_token,
    },
    expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
  };
}

export const LINKEDIN_AUTHORIZE_URL = "https://www.linkedin.com/oauth/v2/authorization";
export const LINKEDIN_TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";

export const PINTEREST_AUTHORIZE_URL = "https://www.pinterest.com/oauth/";
export { PINTEREST_TOKEN_URL };

/**
 * Reddit's code exchange: the app's ID and secret in a Basic header, and a User-Agent naming
 * Backcast, which Reddit asks of every client. A permanent grant brings a refresh token.
 */
async function redditToken(
  http: Http,
  app: OAuthApp,
  code: string,
  redirectUri: string,
  now: () => number,
): Promise<Granted> {
  const res = await http(
    new Request(REDDIT_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: redditBasicAuth(app.clientId, app.clientSecret),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": REDDIT_USER_AGENT,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }).toString(),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!res.ok) {
    throw new TokenExchangeError(`${new URL(REDDIT_TOKEN_URL).host} returned ${res.status}`);
  }
  const body = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1),
      expires_in: z.number().positive(),
    })
    .safeParse(await res.json().catch(() => null));
  if (!body.success) throw new TokenExchangeError("Reddit sent no refresh token");
  return {
    credentials: {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      refreshToken: body.data.refresh_token,
      accessToken: body.data.access_token,
    },
    expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
  };
}

/**
 * Pinterest's code exchange: the app's ID and secret in a Basic header. The access token lasts 30
 * days and the refresh token 60, replaced on every refresh. `continuous_refresh` asks for that kind
 * of refresh token from an app made before Pinterest made it the only kind (2025-09-25); a newer
 * app gets one anyway.
 */
async function pinterestToken(
  http: Http,
  app: OAuthApp,
  code: string,
  redirectUri: string,
  now: () => number,
): Promise<Granted> {
  const res = await http(
    new Request(PINTEREST_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: pinterestBasicAuth(app.clientId, app.clientSecret),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        continuous_refresh: "true",
      }).toString(),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!res.ok) {
    throw new TokenExchangeError(`${new URL(PINTEREST_TOKEN_URL).host} returned ${res.status}`);
  }
  const body = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1),
      expires_in: z.number().positive(),
    })
    .safeParse(await res.json().catch(() => null));
  if (!body.success) throw new TokenExchangeError("Pinterest sent no refresh token");
  return {
    credentials: {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      refreshToken: body.data.refresh_token,
      accessToken: body.data.access_token,
    },
    expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
  };
}

export const TIKTOK_TOKEN_URL =
  "https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/";

/**
 * TikTok's token exchange: a JSON POST, answered with HTTP 200 and the outcome in the body's
 * `code`, 0 for success. Its Marketing API tokens don't expire, so there's no refresh token.
 */
async function tiktokToken(http: Http, app: OAuthApp, code: string): Promise<string> {
  const res = await http(
    new Request(TIKTOK_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ app_id: app.clientId, secret: app.clientSecret, auth_code: code }),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!res.ok) {
    throw new TokenExchangeError(`${new URL(TIKTOK_TOKEN_URL).host} returned ${res.status}`);
  }
  const body = z
    .object({ code: z.literal(0), data: z.object({ access_token: z.string().min(1) }) })
    .safeParse(await res.json().catch(() => null));
  if (!body.success) throw new TokenExchangeError("TikTok sent no access token");
  return body.data.data.access_token;
}

/** Credentials a sign-in granted, and when their access token expires (null: it doesn't). */
export interface Granted {
  credentials: Record<string, string>;
  expiresAt: string | null;
  /**
   * The scopes the platform says it granted, where it says (Google): people can untick scopes on
   * Google's consent screen, and include_granted_scopes adds ones granted before.
   */
  scopes?: string[];
}

/**
 * The scopes a provider needs that a sign-in didn't grant, `openid` aside (it names the person,
 * and grants no data). Empty when the platform didn't say what it granted: the connector's own
 * checks still refuse what it can't read.
 */
export function missingScopes(provider: string, granted: readonly string[] | undefined): string[] {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec || granted === undefined) return [];
  const have = new Set(granted);
  return spec.scopes.filter((s) => s !== "openid" && !have.has(s));
}

/**
 * Trades the authorization code for credentials in the shape the paste form takes, so the same
 * checks save the login. Google: a refresh token. Meta: a long-lived user token. Shopify: an
 * expiring offline access token for the shop, with its refresh token. TikTok: an access token,
 * with the app's id and secret, which listing its advertisers needs. LinkedIn: a refresh token,
 * which the save trades for an access token as Google's is. Klaviyo: the install's refresh and
 * access tokens, with the app's ID and secret, which refreshing needs. Pinterest, Snapchat,
 * Reddit, Criteo and AdRoll: the same (AdRoll's refresh token is single-use, replaced on every
 * refresh). Amazon: the same, with the region it was granted in, whose token host refreshes it.
 * Microsoft:
 * a refresh token, with the app's ID, secret and developer token, which the save trades for an
 * access token as LinkedIn's is.
 */
export async function exchangeCode(
  http: Http,
  provider: string,
  app: Pick<SignInApp, "clientId" | "clientSecret" | "family" | "developerToken">,
  code: string,
  redirectUri: string,
  extra: { shop?: string; codeVerifier?: string; region?: AmazonRegion },
  now: () => number = Date.now,
): Promise<Granted> {
  const app_ = { client_id: app.clientId, client_secret: app.clientSecret };
  if (app.family === "amazon") {
    const region = extra.region ?? "NA";
    const body = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        expires_in: z.number().positive(),
      })
      .safeParse(
        await postForm(http, AMAZON_HOSTS[region].token, {
          ...app_,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      );
    if (!body.success) throw new TokenExchangeError("Amazon sent no refresh token");
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        refreshToken: body.data.refresh_token,
        accessToken: body.data.access_token,
        region,
      },
      expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
    };
  }
  if (app.family === "klaviyo") {
    if (!extra.codeVerifier) throw new TokenExchangeError("no PKCE verifier to finish with");
    return klaviyoToken(http, app, code, redirectUri, extra.codeVerifier, now);
  }
  if (app.family === "pinterest") return pinterestToken(http, app, code, redirectUri, now);
  if (app.family === "reddit") return redditToken(http, app, code, redirectUri, now);
  if (app.family === "google") {
    const body = z
      .object({ refresh_token: z.string().min(1), scope: z.string().optional() })
      .safeParse(
        await postForm(http, "https://oauth2.googleapis.com/token", {
          ...app_,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      );
    if (!body.success) throw new TokenExchangeError("Google sent no refresh token");
    const scope = body.data.scope?.split(" ").filter(Boolean);
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        refreshToken: body.data.refresh_token,
      },
      expiresAt: null,
      ...(scope ? { scopes: scope } : {}),
    };
  }
  if (app.family === "meta") {
    const token = z.object({ access_token: z.string().min(1) });
    const graph = `https://graph.facebook.com/${META_VERSION}/oauth/access_token`;
    const short = token.safeParse(
      await postForm(http, graph, { ...app_, code, redirect_uri: redirectUri }),
    );
    if (!short.success) throw new TokenExchangeError("Meta sent no access token");
    const long = token.safeParse(
      await postForm(http, graph, {
        ...app_,
        grant_type: "fb_exchange_token",
        fb_exchange_token: short.data.access_token,
      }),
    );
    if (!long.success) throw new TokenExchangeError("Meta sent no long-lived token");
    return {
      credentials: { accessToken: long.data.access_token, appSecret: app.clientSecret },
      expiresAt: null,
    };
  }
  if (app.family === "tiktok") {
    return {
      credentials: {
        accessToken: await tiktokToken(http, app, code),
        appId: app.clientId,
        appSecret: app.clientSecret,
      },
      expiresAt: null,
    };
  }
  if (app.family === "tiktok-account") {
    // The account holder's token lasts a day and its refresh token a year; the grant names the
    // account (`open_id`), which keys the login.
    try {
      const granted = await tiktokAccountToken(http, app, code, redirectUri, now);
      return { credentials: granted.credentials, expiresAt: granted.expiresAt };
    } catch {
      throw new TokenExchangeError("TikTok sent no account holder token");
    }
  }
  if (app.family === "microsoft") {
    if (!app.developerToken)
      throw new TokenExchangeError("the Microsoft app has no developer token");
    const body = z.object({ refresh_token: z.string().min(1) }).safeParse(
      await postForm(http, MICROSOFT_TOKEN_URL, {
        ...app_,
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        scope: MICROSOFT_SCOPES.join(" "),
      }),
    );
    if (!body.success) throw new TokenExchangeError("Microsoft sent no refresh token");
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        developerToken: app.developerToken,
        refreshToken: body.data.refresh_token,
      },
      expiresAt: null,
    };
  }
  if (app.family === "snapchat" || app.family === "criteo") {
    const body = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        expires_in: z.number().positive(),
      })
      .safeParse(
        await postForm(http, app.family === "criteo" ? CRITEO_TOKEN_URL : SNAPCHAT_TOKEN_URL, {
          ...app_,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      );
    if (!body.success) {
      throw new TokenExchangeError(
        `${app.family === "criteo" ? "Criteo" : "Snapchat"} sent no refresh token`,
      );
    }
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        refreshToken: body.data.refresh_token,
        accessToken: body.data.access_token,
      },
      expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
    };
  }
  if (app.family === "adroll") {
    const body = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        // AdRoll documents 24 hours; a reply without it is taken at that.
        expires_in: z.coerce.number().positive().default(86_400),
      })
      .safeParse(
        await postForm(http, ADROLL_TOKEN_URL, {
          ...app_,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      );
    if (!body.success) throw new TokenExchangeError("AdRoll sent no refresh token");
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        refreshToken: body.data.refresh_token,
        accessToken: body.data.access_token,
      },
      expiresAt: new Date(now() + body.data.expires_in * 1000).toISOString(),
    };
  }
  if (app.family === "linkedin") {
    // LinkedIn sends a refresh token only to apps it allows programmatic refresh, which the
    // Advertising API product brings; without one the login would die in 60 days.
    const body = z.object({ refresh_token: z.string().min(1) }).safeParse(
      await postForm(http, LINKEDIN_TOKEN_URL, {
        ...app_,
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    );
    if (!body.success) throw new TokenExchangeError("LinkedIn sent no refresh token");
    return {
      credentials: {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        refreshToken: body.data.refresh_token,
      },
      expiresAt: null,
    };
  }
  const shop = extra.shop;
  if (!shop || !SHOP_DOMAIN.test(shop)) throw new TokenExchangeError("no shop to finish with");
  const { expiresAt, refreshTokenExpiresAt, ...tokens } = await exchangeShopifyCode(
    http,
    app,
    code,
    shop,
    now,
  );
  return {
    credentials: { shop, ...tokens, ...(refreshTokenExpiresAt ? { refreshTokenExpiresAt } : {}) },
    expiresAt,
  };
}

/**
 * Shopify's half of the exchange, with the expiry it needs kept. An expiring offline token, which
 * every app created since 2026-12-01 must use (and public apps since 2026-04-01): `expiring=1`
 * asks for an access token that lasts an hour and a refresh token that lasts 90 days.
 */
export async function exchangeShopifyCode(
  http: Http,
  app: Pick<OAuthApp, "clientId" | "clientSecret">,
  code: string,
  shop: string,
  now: () => number = Date.now,
): Promise<{
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: string | undefined;
  expiresAt: string;
}> {
  if (!SHOP_DOMAIN.test(shop)) throw new TokenExchangeError("no shop to finish with");
  const answer = await postForm(http, `https://${shop}/admin/oauth/access_token`, {
    client_id: app.clientId,
    client_secret: app.clientSecret,
    code,
    expiring: "1",
  });
  const granted = expiringToken(answer, now());
  if (!granted) throw new TokenExchangeError("Shopify sent no expiring access token");
  return granted;
}
