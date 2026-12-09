// Which apps a person can sign in to a platform through, and opening one to use. Google's OAuth
// client is the operator's (environment); Google Ads also needs one of the workspace's developer
// tokens, and Meta and Shopify use the workspace's own apps. A workspace can have any number of
// each, so one app can serve every brand or each brand its own.
import { listPlatformApps, openPlatformApp, type ScopedTx, type Vault } from "@backcast/db";
import { googleClient, OAUTH_PROVIDERS, type SignInApp } from "./oauth.ts";

export interface SignInChoice {
  /** The workspace app; null for the operator's Google client alone. */
  appId: string | null;
  label: string;
}

type Env = Record<string, string | undefined>;

/** The ways to sign in to a provider here, in the order the apps were added. Empty: paste only. */
export async function signInChoices(
  tx: ScopedTx,
  provider: string,
  env: Env = process.env,
): Promise<SignInChoice[]> {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return [];
  if (spec.family === "google") {
    if (!googleClient(env)) return [];
    if (provider !== "google-ads") return [{ appId: null, label: "Google" }];
    const tokens = await listPlatformApps(tx, "google-ads");
    return tokens.map((t) => ({ appId: t.id, label: t.label }));
  }
  const apps = await listPlatformApps(tx, spec.family);
  return apps.map((a) => ({ appId: a.id, label: a.label }));
}

/**
 * The app to sign in to a provider through, opened, or null when it isn't one of this workspace's
 * apps for that platform (or Google's client isn't set). Server only: it holds the secret.
 */
export async function signInApp(
  tx: ScopedTx,
  vault: Vault,
  provider: string,
  appId: string | undefined,
  env: Env = process.env,
): Promise<SignInApp | null> {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return null;
  if (spec.family === "google") {
    const client = googleClient(env);
    if (!client) return null;
    if (provider !== "google-ads") {
      return appId === undefined ? { ...client, ...spec, appId: null } : null;
    }
    if (appId === undefined) return null;
    const token = await openPlatformApp(tx, vault, appId, "google-ads");
    if (!token) return null;
    return { ...client, ...spec, appId, developerToken: token.secret };
  }
  if (appId === undefined) return null;
  const app = await openPlatformApp(tx, vault, appId, spec.family);
  if (!app?.clientId) return null;
  return { clientId: app.clientId, clientSecret: app.secret, ...spec, appId };
}
