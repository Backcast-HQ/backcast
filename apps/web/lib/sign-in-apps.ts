// Which apps a person can sign in to a platform through, and opening one to use. Every platform
// signs in through one of the workspace's own apps: Google OAuth clients, Meta apps, Shopify apps.
// A workspace can have any number of each, so one app can serve every brand or each brand its own.
// Google Ads also takes one of the workspace's developer tokens, picked separately: any client with
// any token. The server's own Google client, if its environment sets one, is offered last.
import { listPlatformApps, openPlatformApp, type ScopedTx, type Vault } from "@backcast/db";
import { googleClient, OAUTH_PROVIDERS, type SignInApp } from "./oauth.ts";

export interface SignInChoice {
  /** The workspace app; null for the server's own Google client. */
  appId: string | null;
  label: string;
}

export interface SignInOptions {
  /** The apps (OAuth clients) to sign in through. */
  apps: SignInChoice[];
  /** Google Ads only: the developer tokens to make requests under. */
  tokens?: SignInChoice[];
}

/** The label the server's own Google client goes by in the pickers. */
export const SERVER_GOOGLE_CLIENT = "This server's Google client";

type Env = Record<string, string | undefined>;

/** Whether there's everything needed to sign in: an app, and a token where one is needed. */
export function canSignIn(options: SignInOptions | undefined): boolean {
  if (!options || options.apps.length === 0) return false;
  return options.tokens === undefined || options.tokens.length > 0;
}

/** The ways to sign in to a provider here, in the order the apps were added. */
export async function signInChoices(
  tx: ScopedTx,
  provider: string,
  env: Env = process.env,
): Promise<SignInOptions> {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return { apps: [] };
  const apps: SignInChoice[] = (await listPlatformApps(tx, spec.family)).map((a) => ({
    appId: a.id,
    label: a.label,
  }));
  if (spec.family !== "google") return { apps };
  if (googleClient(env)) apps.push({ appId: null, label: SERVER_GOOGLE_CLIENT });
  if (provider !== "google-ads") return { apps };
  const tokens = await listPlatformApps(tx, "google-ads");
  return { apps, tokens: tokens.map((t) => ({ appId: t.id, label: t.label })) };
}

/**
 * The app to sign in to a provider through, opened, or null when it isn't one of this workspace's
 * apps for that platform (or the token isn't one of its developer tokens). No `appId` means the
 * server's own Google client. Server only: it holds the secrets.
 */
export async function signInApp(
  tx: ScopedTx,
  vault: Vault,
  provider: string,
  appId: string | undefined,
  tokenId?: string | undefined,
  env: Env = process.env,
): Promise<SignInApp | null> {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return null;
  let client: { clientId: string; clientSecret: string } | null;
  if (appId === undefined) {
    client = spec.family === "google" ? googleClient(env) : null;
  } else {
    const app = await openPlatformApp(tx, vault, appId, spec.family);
    client = app?.clientId ? { clientId: app.clientId, clientSecret: app.secret } : null;
  }
  if (!client) return null;
  const opened: SignInApp = { ...client, ...spec, appId: appId ?? null };
  if (provider !== "google-ads") return tokenId === undefined ? opened : null;
  if (tokenId === undefined) return null;
  const token = await openPlatformApp(tx, vault, tokenId, "google-ads");
  if (!token) return null;
  return { ...opened, tokenId, developerToken: token.secret };
}
