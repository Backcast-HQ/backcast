// Which apps a person can sign in to a platform through, and opening one to use. Every platform
// signs in through one of the workspace's own apps: Google OAuth clients, Meta apps, Shopify apps.
// A workspace can have any number of each, so one app can serve every brand or each brand its own.
// Google Ads needs only a Google client: access belongs to the client's Cloud project, at its
// access level (Google retired developer tokens on 2026-09-09). The server's own Google client, if
// its environment sets one, is offered last.
import { listPlatformApps, openPlatformApp, type ScopedTx, type Vault } from "@backcast/db";
import {
  appKindOf,
  googleClient,
  OAUTH_PROVIDERS,
  type OAuthApp,
  type SignInApp,
} from "./oauth.ts";
import { readMicrosoftAppSecret } from "./platform-app-forms.ts";

export interface SignInChoice {
  /** The workspace app; null for the server's own Google client. */
  appId: string | null;
  label: string;
}

export interface SignInOptions {
  /** The apps (OAuth clients) to sign in through. */
  apps: SignInChoice[];
}

/** The label the server's own Google client goes by in the pickers. */
export const SERVER_GOOGLE_CLIENT = "This server's Google client";

type Env = Record<string, string | undefined>;

/** Whether there's an app to sign in through. */
export function canSignIn(options: SignInOptions | undefined): boolean {
  return (options?.apps.length ?? 0) > 0;
}

/** The ways to sign in to a provider here, in the order the apps were added. */
export async function signInChoices(
  tx: ScopedTx,
  provider: string,
  env: Env = process.env,
): Promise<SignInOptions> {
  const spec = OAUTH_PROVIDERS[provider];
  if (!spec) return { apps: [] };
  const apps: SignInChoice[] = (await listPlatformApps(tx, appKindOf(spec.family))).map((a) => ({
    appId: a.id,
    label: a.label,
  }));
  if (spec.family !== "google") return { apps };
  if (googleClient(env)) apps.push({ appId: null, label: SERVER_GOOGLE_CLIENT });
  return { apps };
}

/**
 * The app to sign in to a provider through, opened, or null when it isn't one of this workspace's
 * apps for that platform. No `appId` means the server's own Google client. Server only: it holds
 * the secret.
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
  let client: OAuthApp | null;
  if (appId === undefined) {
    client = spec.family === "google" ? googleClient(env) : null;
  } else {
    const app = await openPlatformApp(tx, vault, appId, appKindOf(spec.family));
    if (!app) {
      client = null;
    } else if (spec.family === "microsoft") {
      // A Microsoft app's secret holds its client secret and developer token together.
      const secret = readMicrosoftAppSecret(app.secret);
      client = secret ? { clientId: app.clientId, ...secret } : null;
    } else {
      client = { clientId: app.clientId, clientSecret: app.secret };
    }
  }
  if (!client) return null;
  return { ...client, ...spec, appId: appId ?? null };
}
