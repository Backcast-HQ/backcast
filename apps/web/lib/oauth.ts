// Signing in with Google, Meta or Shopify to add a login: the authorization code flow, with the
// operator's own app credentials from the environment. Shown only for platforms whose app is set.
// The `state` is signed, expires in ten minutes, is bound to the person's session, workspace and
// client, and pairs with a one-time nonce in a cookie, so it works once, in the browser that
// started it. Scopes are read-only.
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { SHOP_DOMAIN } from "@backcast/db";
import { z } from "zod";

export type OAuthFamily = "google" | "meta" | "shopify";

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

interface ProviderOAuth {
  family: OAuthFamily;
  /** The narrowest scopes each platform offers (read-only, except Google Ads, which has none), and openid where the connector keys logins by the Google account. */
  scopes: readonly string[];
  /** Why the sign-in asks for more than read access, shown under its button. */
  fullAccessReason?: string;
}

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
  "meta-ads": { family: "meta", scopes: ["ads_read"] },
  shopify: { family: "shopify", scopes: ["read_orders", "read_all_orders"] },
};

const ENV: Record<OAuthFamily, [string, string]> = {
  google: ["BACKCAST_GOOGLE_CLIENT_ID", "BACKCAST_GOOGLE_CLIENT_SECRET"],
  meta: ["BACKCAST_META_APP_ID", "BACKCAST_META_APP_SECRET"],
  shopify: ["BACKCAST_SHOPIFY_CLIENT_ID", "BACKCAST_SHOPIFY_CLIENT_SECRET"],
};

/**
 * The operator's app for a provider, or null when it isn't set (or, for Google Ads, when there's
 * no developer token to make requests under), so the sign-in button isn't offered.
 */
export function oauthApp(
  provider: string,
  env: Record<string, string | undefined> = process.env,
): (OAuthApp & { family: OAuthFamily; scopes: readonly string[] }) | null {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return null;
  const [idVar, secretVar] = ENV[spec.family];
  const clientId = env[idVar]?.trim();
  const clientSecret = env[secretVar]?.trim();
  if (!clientId || !clientSecret) return null;
  if (provider === "google-ads" && !env.BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN?.trim()) return null;
  return { clientId, clientSecret, ...spec };
}

export const STATE_TTL_SECONDS = 600;

export const oauthState = z.object({
  provider: z.string(),
  workspaceSlug: z.string(),
  brandId: z.uuid(),
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  nonce: z.string().min(16),
  /** Unix seconds. */
  expires: z.number().int(),
  shop: z.string().optional(),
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
  app: OAuthApp & { family: OAuthFamily; scopes: readonly string[] },
  redirectUri: string,
  state: string,
  shop?: string,
): URL {
  const params = {
    client_id: app.clientId,
    redirect_uri: redirectUri,
    state,
  };
  if (app.family === "google") {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      ...params,
      response_type: "code",
      scope: app.scopes.join(" "),
      // A refresh token, every time: without prompt=consent Google sends one only the first time.
      access_type: "offline",
      prompt: "consent",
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

/**
 * Trades the authorization code for credentials in the shape the paste form takes, so the same
 * checks save the login. Google: a refresh token. Meta: a long-lived user token. Shopify: an
 * offline access token for the shop.
 */
export async function exchangeCode(
  http: Http,
  provider: string,
  app: OAuthApp & { family: OAuthFamily },
  code: string,
  redirectUri: string,
  extra: { shop?: string; developerToken?: string },
): Promise<Record<string, string>> {
  const app_ = { client_id: app.clientId, client_secret: app.clientSecret };
  if (app.family === "google") {
    const body = z.object({ refresh_token: z.string().min(1) }).safeParse(
      await postForm(http, "https://oauth2.googleapis.com/token", {
        ...app_,
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    );
    if (!body.success) throw new TokenExchangeError("Google sent no refresh token");
    return {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      refreshToken: body.data.refresh_token,
      ...(provider === "google-ads" && extra.developerToken
        ? { developerToken: extra.developerToken }
        : {}),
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
    return { accessToken: long.data.access_token, appSecret: app.clientSecret };
  }
  const shop = extra.shop;
  if (!shop || !SHOP_DOMAIN.test(shop)) throw new TokenExchangeError("no shop to finish with");
  const body = z
    .object({ access_token: z.string().min(1) })
    .safeParse(await postForm(http, `https://${shop}/admin/oauth/access_token`, { ...app_, code }));
  if (!body.success) throw new TokenExchangeError("Shopify sent no access token");
  // The app it was granted to, so a shop/redact from this app erases this login (and not one a
  // store's own custom app granted).
  return { shop, accessToken: body.data.access_token, clientId: app.clientId };
}
