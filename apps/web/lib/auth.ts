import { createAuth, type Auth } from "@backcast/auth";
import { nextCookies } from "better-auth/next-js";
import { hostServices } from "./plugins.ts";
import { sessionCookiePrefix, workspaceDomain } from "./workspace-hosts.ts";

let instance: ReturnType<typeof createAuth> | undefined;

function created(): ReturnType<typeof createAuth> {
  if (instance) return instance;
  const systemDatabaseUrl = process.env.DATABASE_SYSTEM_URL;
  const secret = process.env.BACKCAST_AUTH_SECRET;
  const baseURL = process.env.BACKCAST_BASE_URL;
  if (!systemDatabaseUrl || !secret || !baseURL) {
    throw new Error("DATABASE_SYSTEM_URL, BACKCAST_AUTH_SECRET and BACKCAST_BASE_URL must be set");
  }
  // A plugin may set who can sign up (the auth host service); unset, the core's policy applies.
  const { allowSignUp, allowSocialSignUp } = hostServices().auth ?? {};
  // nextCookies lets server actions (the sign-in forms) set the session cookie.
  instance = createAuth({
    systemDatabaseUrl,
    secret,
    baseURL,
    ...(allowSignUp ? { allowSignUp } : {}),
    ...(allowSocialSignUp ? { allowSocialSignUp } : {}),
    ...sharedSession(),
    socialProviders: socialProviders(),
    plugins: [nextCookies()],
  });
  return instance;
}

/**
 * With workspace subdomains, one sign-in on the shared host covers every workspace's host: the
 * session cookie is set on the parent domain, and workspace origins are trusted as places to
 * return to. Every subdomain is this app's own, and no customer-written HTML or script is served
 * from any of them, so sharing the cookie hands it to nothing else. Membership is still checked
 * on every request (requireWorkspace). A workspace on a domain of its own can't share this cookie
 * and would need a sign-in handoff from the shared host instead; nothing here rules that out.
 */
function sharedSession(): {
  cookieDomain?: string;
  cookiePrefix?: string;
  trustedOrigins?: string[];
} {
  const config = workspaceDomain();
  if (!config) return {};
  const port = config.shared.port ? `:${config.shared.port}` : "";
  return {
    cookieDomain: config.domain,
    cookiePrefix: sessionCookiePrefix(),
    trustedOrigins: [`${config.shared.protocol}//*.${config.domain}${port}`],
  };
}

/** The auth server, created on first use so that `next build` needs no secrets. */
export function getAuth(): Auth {
  return created().auth;
}

/** Runs a sign-up under the lock that keeps two sign-ups from both becoming the first account. */
export function serializeSignUp<T>(
  fn: () => Promise<T>,
  ctx: { invitationToken?: string } = {},
): Promise<T> {
  return created().serializeSignUp(fn, ctx);
}

const pair = (id: string, secret: string) => {
  const clientId = process.env[id];
  const clientSecret = process.env[secret];
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
};

/**
 * Google and Microsoft sign-in, each when the operator has set its app. Google's is the same OAuth
 * client that connects Google accounts, turned on with BACKCAST_GOOGLE_SIGN_IN=on; Microsoft's is
 * an app registration in Microsoft Entra.
 */
function socialProviders(): NonNullable<Parameters<typeof createAuth>[0]["socialProviders"]> {
  // The Google client may be set only to connect Google accounts, without the sign-in redirect URI
  // registered: Google sign-in is its own choice.
  const google =
    process.env.BACKCAST_GOOGLE_SIGN_IN === "on"
      ? pair("BACKCAST_GOOGLE_CLIENT_ID", "BACKCAST_GOOGLE_CLIENT_SECRET")
      : undefined;
  const microsoft = pair("BACKCAST_MICROSOFT_CLIENT_ID", "BACKCAST_MICROSOFT_CLIENT_SECRET");
  const tenantId = process.env.BACKCAST_MICROSOFT_TENANT_ID;
  return {
    ...(google ? { google } : {}),
    ...(microsoft ? { microsoft: { ...microsoft, ...(tenantId ? { tenantId } : {}) } } : {}),
  };
}

export type SocialProvider = "google" | "microsoft";

/** The sign-in providers this install offers, in the order the buttons show. */
export function signInProviders(): SocialProvider[] {
  const all = socialProviders();
  return (["google", "microsoft"] as const).filter((p) => all[p] !== undefined);
}
