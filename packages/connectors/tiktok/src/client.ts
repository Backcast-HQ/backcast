// The TikTok account holder's login (ADR 0050, amending ADR 0010): a grant from the person who
// holds one TikTok account, through the workspace's TikTok developer app once its "TikTok Accounts"
// permission is on. Its code is traded at `/tt_user/oauth2/token/`, not the advertiser endpoint.
// The access token lasts a day and is renewed with a refresh token that lasts a year; the token
// response names the account (`open_id`), which every Accounts API call takes as `business_id`.
// Calls go through TikTok Ads' client: the same host, version, envelope and error codes.
import {
  API_BASE,
  tiktokError,
  tiktokGet,
  type TokenContext,
} from "@backcast/connector-tiktok-ads";
import {
  type RefreshContext,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export { API_BASE, tiktokGet };

/** TikTok's account holder authorization page: the "TikTok account holder authorization URL". */
export const AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
export const TOKEN_URL = `${API_BASE}/tt_user/oauth2/token/`;
export const REFRESH_URL = `${API_BASE}/tt_user/oauth2/refresh_token/`;

/**
 * The scopes the account holder grants (ADR 0050): the account's name, username and counts, its
 * insights, its tier, and its post list. Nothing that comments, publishes or messages, and not
 * `video.insights`.
 */
export const ACCOUNT_SCOPES = [
  "user.info.basic",
  "user.info.username",
  "user.info.stats",
  "user.insights",
  "user.account.type",
  "video.list",
] as const;

export const credentialsSchema = z.object({
  /** The workspace's TikTok app: refreshing the token needs its id and secret. */
  appId: z.string().min(1),
  appSecret: z.string().min(1),
  /** Lasts a year; TikTok may send a new one with each refresh. */
  refreshToken: z.string().min(1),
  /** Lasts a day; refreshed before it runs out. */
  accessToken: z.string(),
  /** The TikTok account the grant is for: `business_id` on every call, and the login's key. */
  openId: z.string().min(1).max(100),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export type CallContext = TokenContext & { credentials: Credentials };

const grant = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  open_id: z.string().min(1).max(100).optional(),
});
const envelope = z.object({
  code: z.number(),
  message: z.string().optional(),
  data: z.unknown().optional(),
});

type Http = (request: Request) => Promise<Response>;

/** One JSON POST to a token endpoint, unwrapped from TikTok's envelope into a grant. */
async function postToken(
  http: Http,
  url: string,
  body: Record<string, string>,
  signal: AbortSignal,
): Promise<z.infer<typeof grant>> {
  let res: Response;
  try {
    res = await http(
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal,
      }),
    );
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TransientError(`TikTok token request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (res.status === 429) throw new RateLimitedError(`TikTok token request: HTTP ${res.status}`);
  if (res.status >= 500) throw new TransientError(`TikTok token request: HTTP ${res.status}`);
  let parsed: z.infer<typeof envelope>;
  try {
    parsed = envelope.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`TikTok token request returned ${res.status} without its envelope`);
  }
  if (parsed.code !== 0) {
    const sorted = tiktokError(parsed.code, parsed.message ?? "");
    // A rate limit or TikTok's own fault passes again later; any other refusal of a code or a
    // refresh token (expired, revoked, the app's permission turned off) needs a fresh sign-in.
    if (sorted instanceof RateLimitedError || sorted instanceof TransientError) throw sorted;
    throw new ReauthRequiredError(sorted.message);
  }
  const data = grant.safeParse(parsed.data);
  if (!data.success) throw new ReauthRequiredError("TikTok sent no access token");
  return data.data;
}

/**
 * Trades the account holder's authorization code (valid ten minutes) for credentials in the
 * shape the paste form takes, and when the access token expires.
 */
export async function exchangeAuthCode(
  http: Http,
  app: { clientId: string; clientSecret: string },
  code: string,
  redirectUri: string,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const got = await postToken(
    http,
    TOKEN_URL,
    {
      client_id: app.clientId,
      client_secret: app.clientSecret,
      grant_type: "authorization_code",
      auth_code: code,
      redirect_uri: redirectUri,
    },
    AbortSignal.timeout(30_000),
  );
  if (!got.refresh_token || !got.open_id) {
    throw new ReauthRequiredError("TikTok sent no refresh token or account");
  }
  return {
    credentials: {
      appId: app.clientId,
      appSecret: app.clientSecret,
      refreshToken: got.refresh_token,
      accessToken: got.access_token,
      openId: got.open_id,
    },
    expiresAt: new Date(now() + got.expires_in * 1000).toISOString(),
  };
}

/**
 * A new day's access token from the refresh token, keeping the refresh token TikTok sends with it.
 * A pasted refresh token comes with no account yet: the refresh names it.
 */
export async function refreshAccessToken(
  ctx: RefreshContext<Partial<Credentials> & Pick<Credentials, "appId" | "appSecret">>,
  now: () => number = Date.now,
): Promise<{ credentials: Credentials; expiresAt: string }> {
  const { appId, appSecret, refreshToken } = ctx.credentials;
  if (!refreshToken) throw new ReauthRequiredError("No TikTok refresh token to renew with");
  const got = await postToken(
    ctx.http,
    REFRESH_URL,
    {
      client_id: appId,
      client_secret: appSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    },
    ctx.signal,
  );
  const openId = got.open_id ?? ctx.credentials.openId;
  if (!openId) throw new ReauthRequiredError("TikTok named no account for the refresh token");
  return {
    credentials: {
      appId,
      appSecret,
      refreshToken: got.refresh_token ?? refreshToken,
      accessToken: got.access_token,
      openId,
    },
    expiresAt: new Date(now() + got.expires_in * 1000).toISOString(),
  };
}
