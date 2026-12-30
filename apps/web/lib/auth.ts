import {
  createAuth,
  type Auth,
  type Confirmations,
  type HeldSignIns,
  type PasswordResets,
  type WaysToSignIn,
} from "@backcast/auth";
import { createLogger } from "@backcast/core";
import { nextCookies } from "better-auth/next-js";
import { accountLog, noteSignIn } from "./audit-sign-ins.ts";
import { verificationEmail } from "./email-settings.ts";
import {
  CONFIRM_ADDRESS_PATH,
  emailVerificationOn,
  VERIFICATION_EMAILS_PER_ADDRESS_HOUR,
  VERIFICATION_LINK_HOURS,
  verificationEmailsPerHour,
} from "./email-verification.ts";
import { hostServices } from "./plugins.ts";
import { HELD_SIGN_IN_PATH } from "./held-sign-in-paths.ts";
import { tellOwner } from "./sign-in-changed.ts";
import { newsCookie } from "./sign-in-news.ts";
import { rateLimiter } from "./rate-limits.ts";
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
    onAccountChange: tellOwner,
    heldSignInPath: HELD_SIGN_IN_PATH,
    joinedCookie: newsCookie(),
    socialProviders: socialProviders(),
    plugins: [nextCookies()],
    // Only where a host keeps audit logs (ADR 0061).
    ...(hostServices().auditLog
      ? {
          onSession: ({ type, userId, headers }) => noteSignIn(`auth.${type}`, { userId }, headers),
          accountLog,
        }
      : {}),
    ...(emailVerificationRequired()
      ? {
          emailVerification: {
            send: sendVerification,
            expiresIn: VERIFICATION_LINK_HOURS * 60 * 60,
            page: CONFIRM_ADDRESS_PATH,
          },
        }
      : {}),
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

const log = createLogger({ fields: { service: "web", task: "verify-email" } });
const perAddress = rateLimiter({
  scope: "verify-email:address",
  limit: VERIFICATION_EMAILS_PER_ADDRESS_HOUR,
  windowMs: 60 * 60_000,
});
// So a script cycling through addresses can't send mail in bulk from the install's address.
const install = rateLimiter({
  scope: "verify-email:install",
  limit: verificationEmailsPerHour(process.env),
  windowMs: 60 * 60_000,
});

/** What sending a verification email came to: sent, held back by a limit, or failed. */
export type VerificationDelivery = "sent" | "limited" | "failed";

/**
 * Mails a verification link, within the hourly limits: per address, and for the whole install.
 * Past either it sends nothing. A failed send, or a limit that can't be checked, is logged and
 * answers "failed". Sign-up and sign-in send through here, and so does a host's staff resending
 * one (lib/support-services.ts), so every verification email counts against the same limits.
 */
export async function deliverVerification({
  to,
  url,
}: {
  to: string;
  url: string;
}): Promise<VerificationDelivery> {
  try {
    // The address is checked first, so one address over its limit never reaches the install's
    // count, and counted only once the install allows a send. Counting it can still refuse when
    // sends to one address race: then nothing goes.
    if ((await perAddress.wait(to)) > 0) {
      log.warn("verification email skipped: hourly limit for the address");
      return "limited";
    }
    if ((await install.hit("install")) > 0) {
      log.warn("verification email skipped: hourly limit for the install");
      return "limited";
    }
    if ((await perAddress.hit(to)) > 0) {
      log.warn("verification email skipped: hourly limit for the address");
      return "limited";
    }
    // Loaded when first needed: the sender is server-only.
    const { sendEmail } = await import("./email.ts");
    await sendEmail(verificationEmail({ to, link: url, hours: VERIFICATION_LINK_HOURS }));
    return "sent";
  } catch (error) {
    // The error's class only: the SMTP URL carries a password, and the link is a credential.
    log.warn("verification email failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return "failed";
  }
}

/**
 * Mails a verification link at sign-up or sign-in, without waiting for it: a sign-up that sends
 * mail then takes as long as one for a taken address that doesn't, so the time it takes can't tell
 * anyone which it was, and the sign-up lock isn't held through an SMTP round trip. The limits are
 * checked off the request too. Either way the form says to check email, and signing in again
 * sends another.
 */
function sendVerification(message: { to: string; url: string }): Promise<void> {
  void deliverVerification(message);
  return Promise.resolve();
}

/**
 * A fresh verification link for an account that hasn't confirmed its address, as signing in sends.
 * `callbackURL` is where confirming goes on to. Null when verification is off, or there's no such account
 * waiting. Sends nothing.
 */
export function verificationLinkFor(
  userId: string,
  callbackURL: string,
): Promise<{ email: string; name: string; url: string } | null> {
  return created().verificationLink(userId, callbackURL);
}

/**
 * Whether password sign-up must confirm its address by email first (BACKCAST_EMAIL_VERIFICATION).
 * Throws when it's on and email isn't set up; instrumentation.ts checks at startup.
 */
export function emailVerificationRequired(): boolean {
  return emailVerificationOn(process.env);
}

/** The auth server, created on first use so that `next build` needs no secrets. */
export function getAuth(): Auth {
  return created().auth;
}

/** Google and Microsoft sign-ins that have to wait (ADR 0065). Reached through lib/held-sign-in.ts. */
export function heldSignIns(): HeldSignIns {
  return created().held;
}

/** Links that confirm a new account's address, with its password (ADR 0065). */
export function confirmations(): Confirmations {
  return created().confirm;
}

/** The ways the signed-in person has in, and changing them (ADR 0065). */
export function waysToSignIn(): WaysToSignIn {
  return created().ways;
}

/** Links that set a new password (ADR 0065). Ask for one through lib/password-reset.ts. */
export function passwordResets(): PasswordResets {
  return created().resets;
}

/**
 * Makes a password account, asking the sign-up rule before anything looks the address up, so a
 * refusal reads the same whether the address has an account or not. Runs under the lock that keeps
 * two sign-ups from both becoming the first account.
 */
export async function signUpWithPassword(
  body: { name: string; email: string; password: string; callbackURL?: string },
  headers: Headers,
  ctx: { invitationToken?: string; setupCode?: string } = {},
): Promise<void> {
  await created().signUpWithPassword(body, headers, ctx);
}

/**
 * Whether an address a workspace's identity provider vouches for may have an account made (ADR 0064).
 * By the core's rule, yes: the provider is that workspace's standing invitation, and there's a
 * workspace, so never an install's first account. A host with a rule of its own is asked, as for
 * Google and Microsoft: with a rule for passwords alone, it makes none.
 */
export async function ssoAccountAllowed(email: string): Promise<boolean> {
  const { allowSignUp, allowSocialSignUp } = hostServices().auth ?? {};
  if (allowSocialSignUp) return created().ask(allowSocialSignUp, email);
  return allowSignUp === undefined;
}

/**
 * Whether the sign-up form asks for the setup code: the install has no users yet, and no plugin
 * sets its own sign-up rule.
 */
export function setupCodeRequired(): Promise<boolean> {
  return created().setupCodeRequired();
}

/**
 * At startup, while the install has no users: makes a fresh setup code for the first account and
 * prints it to the log, the one place it's shown, so whoever runs the install can create the first
 * account and nobody who merely found its address can. Each start prints a new one and the last
 * printed is the one that works, so restarting the web app is how to get a lost code. Written
 * straight to stdout, not through console or the logger, so error reporting never picks it up.
 * A failure is logged without the code and doesn't stop the app.
 */
export async function announceSetupCode(
  write: (text: string) => void = (text) => process.stdout.write(text),
): Promise<void> {
  try {
    const code = await created().newSetupCode();
    if (!code) return;
    write(setupCodeBanner(code));
  } catch (error) {
    console.warn(
      "No setup code for the first account: the database couldn't be reached. Restart the web app to try again.",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

/** What the log says about the setup code. */
export function setupCodeBanner(code: string): string {
  return [
    "",
    "backcast: this install has no accounts yet. To create the first one, which owns it, open the",
    "backcast: sign-up page and enter this one-time setup code:",
    "backcast:",
    `backcast:     ${code}`,
    "backcast:",
    "backcast: It works once, and only until the first account exists. Restarting the web app",
    "backcast: prints a new one and retires this one.",
    "",
    "",
  ].join("\n");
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
