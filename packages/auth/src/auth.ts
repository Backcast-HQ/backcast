import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createEmailVerificationToken } from "better-auth/api";
import { AsyncLocalStorage } from "node:async_hooks";
import { SIGNUP_SOURCE_COOKIE, signupSourceFromCookieHeader } from "@backcast/core/signup-source";
import {
  advisoryLock,
  clearSetupCode,
  guardedPool,
  hashInvitationToken,
  issueSetupCode,
  recordSignupSource,
  setupCodeMatches,
  SIGN_UP_LOCK_KEY,
  type HeldLock,
} from "@backcast/db";
import { accounts, sessions } from "@backcast/db";
import { and, eq } from "drizzle-orm";
import type pg from "pg";
import {
  accountDeps,
  PASSWORD_LENGTH,
  register,
  sessionStarter,
  startSession,
  type AccountHooks,
} from "./account.ts";
import { callbackHook } from "./callback.ts";
import { confirmations, confirmationUrl } from "./confirm.ts";
import { heldSignIns } from "./held.ts";
import { passwordResets } from "./reset.ts";
import { waysToSignIn } from "./ways.ts";

export interface AuthConfig extends AccountHooks {
  /** Postgres URL for backcast_system: sign-in happens before a workspace is chosen, outside RLS. */
  systemDatabaseUrl: string;
  /** Signs session cookies. At least 32 characters. */
  secret: string;
  /** Public URL of the web app, e.g. https://backcast.example.com. */
  baseURL: string;
  /**
   * Whether this email may create an account. The default, firstOrInvited, lets in the first
   * person, who sets up the install, only with its one-time setup code (issueSetupCode), and after
   * them only someone holding an open invitation's link for that address. Asked before Better
   * Auth looks the address up (signUpWithPassword), so an address it refuses is told the same
   * whether it has an account or not. An address it lets in that already has an account is told so,
   * unless emailVerification is set: a rule that lets anyone in should set it too.
   */
  allowSignUp?: (email: string, db: pg.Pool, ctx: SignUpContext) => Promise<boolean>;
  /**
   * Whether Google or Microsoft may create an account for this address. Asked only about an address
   * that has been proven, so `emailVerified` is always true: a provider that doesn't vouch for it
   * never makes an account by itself. The person opens a link mailed to the address first, and then
   * this is asked (heldSignInPath). The default,
   * socialSignUpAllowed, lets in an invited address the provider vouches for, but only when
   * allowSignUp is the default too: with a custom allowSignUp, set this as well, or social
   * sign-up makes no accounts.
   */
  allowSocialSignUp?: (
    user: { email: string; emailVerified: boolean },
    db: pg.Pool,
  ) => Promise<boolean>;
  /**
   * Sign-in with Google or Microsoft, for each one the operator has set up. Either can sign in
   * someone who already has an account with that email (Google's, or Microsoft's when verified),
   * and sign up someone with an open invitation. The first account is always made with a password.
   */
  socialProviders?: {
    google?: { clientId: string; clientSecret: string };
    /** `tenantId`: "common" (the default) for any work, school or personal account. */
    microsoft?: { clientId: string; clientSecret: string; tenantId?: string };
  };
  /** Framework glue, such as Better Auth's `nextCookies()` so Next server actions set cookies. */
  plugins?: BetterAuthPlugin[];
  /**
   * Shares the session across subdomains: the session cookie is set on this domain (for example
   * "example.com"), so signing in on app.example.com signs in on acme.example.com too. Only for a
   * domain whose every subdomain this app serves. Unset, the cookie stays on the one host.
   */
  cookieDomain?: string;
  /** The session cookies' name prefix. Unset, Better Auth's own ("better-auth"). */
  cookiePrefix?: string;
  /**
   * Origins besides baseURL that may send requests and be returned to after sign-in, such as
   * "https://*.example.com". Patterns as in Better Auth's trustedOrigins.
   */
  trustedOrigins?: string[];
  /**
   * Email verification for password sign-up, off when unset. When set, a password sign-up makes
   * the account but no session, and `send` mails a link to the address; the account can't sign in
   * with its password until the link is followed. Signing in before then sends a fresh link.
   * Google and Microsoft never join an account whose address isn't verified, whether this is set
   * or not.
   */
  emailVerification?: EmailVerificationConfig;
  /**
   * Told when someone signs in, by any way, and when they sign out themselves (an expired session
   * isn't a sign-out), with the request's headers. Called once the session is saved or deleted; it
   * must return at once and never throw.
   */
  onSession?: (event: SessionEvent) => void;
  /**
   * The page for a Google or Microsoft sign-in that has to wait (ADR 0065), a path on baseURL: the
   * address has an account nobody has confirmed, or the provider doesn't vouch for the address. The
   * browser gets there with a cookie (heldCookieName) that `held` takes. Unset, such a sign-in is
   * refused, with `error` on the way back.
   */
  heldSignInPath?: string;
  /**
   * A cookie to leave when Google or Microsoft was joined to an account as it signed in, so the page
   * after can say so: its value is the provider, for a minute, readable by the page's own script. It
   * decides nothing. `domain` as cookieDomain.
   */
  joinedCookie?: { name: string; domain?: string };
}

/** What happened to an account's session. */
export interface SessionEvent {
  type: "signed_in" | "signed_out";
  userId: string;
  headers: Headers | null;
}

export interface EmailVerificationConfig {
  /**
   * Sends the link. `url` is absolute, on `baseURL`. Better Auth logs an error thrown at sign-up,
   * and fails a sign-in with it, so a caller that wants sign-in to say "check your email" anyway
   * handles its own errors.
   */
  send: (message: { to: string; name: string; url: string }) => Promise<void>;
  /** How long a link works, in seconds. Default: a day. */
  expiresIn?: number;
  /**
   * The page the link opens, a path on baseURL (ADR 0065): it takes the token from the fragment and
   * asks for the account's password (`confirm`). Better Auth's own route, which confirms an address
   * on a click whoever made the account, then answers 404. Unset, links go to that route.
   */
  page?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long an emailed verification link works by default: a day. */
export const VERIFICATION_LINK_SECONDS = 60 * 60 * 24;

/**
 * The error code sign-up refuses with when the address may not make an account (allowSignUp).
 * signUpWithPassword refuses with a 403 carrying this code, whether verification is on or not,
 * before Better Auth looks the address up. The user-create hook, which asks again under the
 * sign-up lock, refuses with a 422 and this code when verification is on (Better Auth would answer
 * a 403 from there as if the address already had an account, hiding the refusal), and with a plain
 * 403 when it's off.
 */
export const SIGN_UP_NOT_ALLOWED = "SIGN_UP_NOT_ALLOWED";

/**
 * What a sign-up brings with it besides the email: the invitation link's token, and the setup
 * code the first account needs, each if any.
 */
export interface SignUpContext {
  invitationToken?: string;
  setupCode?: string;
}

export async function onlyFirstUser(_email: string, db: pg.Pool): Promise<boolean> {
  const { rows } = await db.query<{ any: boolean }>("select exists (select 1 from users) as any");
  return !rows[0]?.any;
}

/**
 * Whether Microsoft vouches for the email on a sign-in. Its `email` claim alone proves nothing: any
 * tenant's admin can put any address on an account (the "nOAuth" problem). Microsoft's answer is
 * the optional `xms_edov` claim, true when the address's domain is verified as the tenant's own,
 * so that's what counts. An explicit `email_verified: false` refuses either way. Unvouched, it can
 * sign in to an account it's already linked to, but never link itself to another or make a new one.
 */
export function microsoftEmailVerified(profile: Record<string, unknown>): boolean {
  if (typeof profile.email !== "string" || profile.email === "") return false;
  if (profile.email_verified === false || profile.email_verified === "false") return false;
  return profile.xms_edov === true || profile.xms_edov === "true" || profile.xms_edov === "1";
}

/** Whether Google vouches for the email on a sign-in: its `email_verified` claim. */
export function googleEmailVerified(profile: Record<string, unknown>): boolean {
  return profile.email_verified === true || profile.email_verified === "true";
}

/**
 * Whether an address has an open invitation to any workspace. Enough for Google or Microsoft, which
 * prove the person owns the address; a password sign-up must also bring the link (firstOrInvited).
 */
async function invited(email: string, db: pg.Pool): Promise<boolean> {
  const { rows } = await db.query<{ invited: boolean }>(
    `select exists (
       select 1 from invitations
       where email = $1 and accepted_at is null and revoked_at is null and expires_at > now()
     ) as invited`,
    [email.trim().toLowerCase()],
  );
  return rows[0]?.invited === true;
}

/**
 * The first person, with the install's setup code, or someone with the link of an open invitation
 * for this address. Being first isn't enough: whoever reaches a new install's sign-up page first
 * could be anyone who found its address, so the first account must bring the code the web app
 * printed to its log (issueSetupCode), which works only while there are no users. Knowing that an
 * address was invited isn't enough either: the link's token must match, so nobody can claim an
 * invited address without the link.
 */
export async function firstOrInvited(
  email: string,
  db: pg.Pool,
  ctx: SignUpContext = {},
): Promise<boolean> {
  if (ctx.setupCode !== undefined && (await setupCodeMatches(db, ctx.setupCode))) return true;
  if (!ctx.invitationToken) return false;
  const { rows } = await db.query<{ invited: boolean }>(
    `select exists (
       select 1 from invitations
       where email = $1 and token_hash = $2
         and accepted_at is null and revoked_at is null and expires_at > now()
     ) as invited`,
    [email.trim().toLowerCase(), hashInvitationToken(ctx.invitationToken)],
  );
  return rows[0]?.invited === true;
}

/**
 * Whether a Google or Microsoft sign-in may make a new account: only for an address with an open
 * invitation, and only when the provider vouches for it.
 */
export async function socialSignUpAllowed(
  user: { email: string; emailVerified: boolean },
  db: pg.Pool,
): Promise<boolean> {
  return user.emailVerified && (await invited(user.email, db));
}

const timestamps = { createdAt: "created_at", updatedAt: "updated_at" } as const;

/**
 * Routes that check a password over HTTP, or change how someone signs in. IP tracking is off, so Better Auth's own rate limiter
 * can't tell callers apart, and these would take unlimited guesses: sign-in and sign-up from
 * anyone, and the two that test the current password from anyone holding a session cookie. The
 * app's forms call sign-in and sign-up in process (`auth.api`), behind their own throttle, and the
 * app uses neither of the others, so over HTTP all four answer 404.
 */
export const DISABLED_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/verify-password",
  "/change-password",
  // How someone signs in is changed only by this package's own functions, which ask for a recent
  // sign-in, keep the last way in, end the other sign-ins and say what happened (ADR 0065).
  "/link-social",
  "/unlink-account",
  "/change-email",
  "/request-password-reset",
  "/reset-password",
] as const;

/**
 * With email verification on, also Better Auth's resend route: it mails a link to any unverified
 * account's address, for anyone who asks. Signing in with the right password sends a fresh link
 * instead, behind the sign-in form's throttle. With it off the route is left as it was.
 */
const VERIFICATION_DISABLED_PATHS = ["/send-verification-email"] as const;

export function createAuth(config: AuthConfig) {
  if (config.secret.length < 32) throw new Error("the auth secret must be at least 32 characters");
  const pool = guardedPool({ connectionString: config.systemDatabaseUrl, max: 5 }, "auth");
  const allowSignUp = config.allowSignUp ?? firstOrInvited;
  // Only the core's own policy asks the first account for a setup code; a plugin's decides itself.
  const defaultPolicy = config.allowSignUp === undefined;
  const allowSocialSignUp =
    config.allowSocialSignUp ??
    (config.allowSignUp === undefined ? socialSignUpAllowed : async () => false);
  const { google, microsoft } = config.socialProviders ?? {};
  const verification = config.emailVerification;
  const onSession = config.onSession;
  // allowSignUp and Better Auth's insert of the user are separate statements, so two sign-ups at
  // once could both pass the check (two first users). Every sign-up holds one advisory lock from
  // just before the check until the sign-up is done. The user-create hook takes it (after the
  // password is hashed, so the slow part runs outside it); serializeSignUp releases it.
  const signUpLock = advisoryLock(config.systemDatabaseUrl, SIGN_UP_LOCK_KEY);
  /** Set while an account is made for an address its owner has just proven with a mailed link. */
  const provenSignUp = new AsyncLocalStorage<true>();
  /** Set while a sign-in gets a new cookie, having ended every other (ways.ts). */
  const renewing = new AsyncLocalStorage<true>();
  const signUpScope = new AsyncLocalStorage<{ lock?: HeldLock; ctx: SignUpContext }>();

  /**
   * Runs a sign-up (`auth.api.signUpEmail`) so that its user insert is serialized with every
   * other. Any path that creates users must go through this: the hook refuses users created
   * outside it.
   */
  async function serializeSignUp<T>(fn: () => Promise<T>, ctx: SignUpContext = {}): Promise<T> {
    const scope: { lock?: HeldLock; ctx: SignUpContext } = { ctx };
    try {
      return await signUpScope.run(scope, fn);
    } finally {
      await scope.lock?.release();
    }
  }

  const deps = accountDeps(pool, config);
  const base = config.baseURL.replace(/(?<!\/)\/+$/, "");
  const callback = callbackHook({
    ...deps,
    heldURL: config.heldSignInPath ? `${base}${config.heldSignInPath}` : null,
    secure: config.baseURL.startsWith("https://"),
    joinedCookie: config.joinedCookie ?? null,
  });

  const auth = betterAuth({
    appName: "Backcast",
    baseURL: config.baseURL,
    secret: config.secret,
    database: pool,
    telemetry: { enabled: false },
    disabledPaths: [
      ...DISABLED_PATHS,
      ...(verification ? VERIFICATION_DISABLED_PATHS : []),
      ...(verification?.page ? ["/verify-email"] : []),
    ],
    ...(config.trustedOrigins ? { trustedOrigins: config.trustedOrigins } : {}),
    plugins: [sessionStarter, ...(config.plugins ?? [])],
    hooks: { after: callback.after },
    socialProviders: {
      // Redirect sign-in only: a posted ID token (`/sign-in/social` with idToken) is refused.
      ...(google
        ? {
            google: {
              ...google,
              prompt: "select_account" as const,
              disableIdTokenSignIn: true,
              mapProfileToUser: (profile) => {
                const claims: Record<string, unknown> = { ...profile };
                return callback.came("google", claims, googleEmailVerified(claims));
              },
            },
          }
        : {}),
      ...(microsoft
        ? {
            microsoft: {
              ...microsoft,
              tenantId: microsoft.tenantId || "common",
              prompt: "select_account" as const,
              // Sign-in only: no refresh token (offline_access) and no Graph calls for a photo.
              disableDefaultScope: true,
              scope: ["openid", "profile", "email"],
              disableProfilePhoto: true,
              disableIdTokenSignIn: true,
              mapProfileToUser: (profile: Record<string, unknown>) => {
                return callback.came("microsoft", profile, microsoftEmailVerified(profile));
              },
            },
          }
        : {}),
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_LENGTH.min,
      maxPasswordLength: PASSWORD_LENGTH.max,
      // Also skips the session at sign-up, and answers a sign-up for an address that already has
      // an account as if it were new. That alone doesn't hide who has an account: a refusal from
      // the sign-up rule would still differ, so signUpWithPassword asks the rule first.
      requireEmailVerification: verification !== undefined,
    },
    ...(verification
      ? {
          emailVerification: {
            sendVerificationEmail: async ({
              user,
              url,
              token,
            }: {
              user: { email: string; name: string };
              url: string;
              token: string;
            }) => {
              const next = URL.parse(url)?.searchParams.get("callbackURL") ?? "/";
              const link = verification.page
                ? confirmationUrl(`${base}${verification.page}`, token, next)
                : url;
              await verification.send({ to: user.email, name: user.name, url: link });
            },
            sendOnSignUp: true,
            // An unverified account signing in with the right password gets a fresh link.
            sendOnSignIn: true,
            // Following the link confirms the address but doesn't sign anyone in: the person then
            // signs in with their password. Signing in whoever opens a link would let someone send
            // their own account's link to another person and switch them into it.
            autoSignInAfterVerification: false,
            expiresIn: verification.expiresIn ?? VERIFICATION_LINK_SECONDS,
          },
        }
      : {}),
    // A sign-in that fails before Backcast knows where to return to (lost or stale state) lands on
    // the sign-in page, which says what happened, not on Better Auth's own error page.
    onAPIError: { errorURL: `${config.baseURL.replace(/\/$/, "")}/sign-in` },
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { disableIpTracking: true },
      useSecureCookies: config.baseURL.startsWith("https://"),
      ...(config.cookiePrefix ? { cookiePrefix: config.cookiePrefix } : {}),
      ...(config.cookieDomain
        ? { crossSubDomainCookies: { enabled: true, domain: config.cookieDomain } }
        : {}),
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", ...timestamps },
    },
    session: {
      modelName: "sessions",
      // Two weeks, renewed at most once a day while in use.
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        ...timestamps,
      },
    },
    account: {
      modelName: "accounts",
      // Tokens from Google or Microsoft sign-in are never used again, but Better Auth stores the
      // access and refresh tokens: encrypted with the auth secret. The ID token isn't kept at all
      // (databaseHooks.account).
      encryptOAuthTokens: true,
      // A provider joins an existing account only when both the provider and the account vouch
      // for the address. A password account vouches only once its owner has followed an emailed
      // link (emailVerification); until then, and always with verification off, whoever made it
      // may not own the address, and joining it would hand them the provider's sign-in. That
      // sign-in is held instead (held.ts, ADR 0065). These are Better Auth's defaults, spelled out
      // so they can't drift: no provider is trusted to skip the check.
      accountLinking: { requireLocalEmailVerified: true, trustedProviders: [] },
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        ...timestamps,
      },
    },
    verification: {
      modelName: "verifications",
      fields: { expiresAt: "expires_at", ...timestamps },
    },
    databaseHooks: {
      ...(onSession
        ? {
            session: {
              create: {
                after: async (session, context) => {
                  // The same sign-in going on under a new cookie.
                  if (renewing.getStore()) return;
                  onSession({
                    type: "signed_in",
                    userId: session.userId,
                    headers: context?.headers ?? null,
                  });
                },
              },
              delete: {
                // Deleting an expired session comes here too, from reading it.
                after: async (session, context) => {
                  if (context?.path !== "/sign-out") return;
                  onSession({
                    type: "signed_out",
                    userId: session.userId,
                    headers: context.headers ?? null,
                  });
                },
              },
            },
          }
        : {}),
      account: {
        // Sign-in reads the ID token once, at the callback; nothing needs it after.
        create: {
          before: async (account) => ({ data: { ...account, idToken: null } }),
          after: async (account) => callback.added(account.userId, account.providerId),
        },
        update: {
          before: async (account) =>
            "idToken" in account ? { data: { ...account, idToken: null } } : { data: account },
        },
      },
      user: {
        update: {
          // Better Auth confirms the address of an account a provider is already on as soon as the
          // provider vouches for it, whatever password the account has. callback.ts decides instead.
          before: async (user) =>
            callback.returning() && user.emailVerified === true ? false : { data: user },
        },
        create: {
          before: async (user, context) => {
            const scope = signUpScope.getStore();
            if (!scope) {
              // Not a password sign-up, so a Google or Microsoft one: by default only for an
              // invited address the provider vouches for. It's never the first account, so it
              // needs no lock.
              // Only Better Auth's OAuth callback: ID-token sign-in is off.
              // Or one whose address was proven since, by a mailed link (held.ts).
              const social = context?.path?.startsWith("/callback/") ?? false;
              if (!social && !provenSignUp.getStore()) {
                throw new Error("sign-up must run inside serializeSignUp");
              }
              // Never on the word of a provider that doesn't vouch for the address, whatever the rule
              // says: anyone could take one that's free, and the page for it would tell which are.
              // The sign-in is held instead, and the rule asked once the address is proven.
              if (!user.emailVerified) return false;
              const email = user.email.toLowerCase();
              if (!(await allowSocialSignUp({ email, emailVerified: true }, pool))) {
                // false, not an error: Better Auth then sends them back to sign-in with
                // ?error=unable_to_create_user, which the page explains.
                return false;
              }
              return { data: { ...user, email } };
            }
            scope.lock ??= await signUpLock.acquire();
            const email = user.email.toLowerCase();
            // signUpWithPassword asked already; asked again here, under the lock, so a setup code
            // spent or an invitation accepted in between still refuses.
            if (!(await allowSignUp(email, pool, scope.ctx))) {
              // Without verification, exactly the refusal sign-up has always given.
              if (!verification) {
                throw new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" });
              }
              throw new APIError("UNPROCESSABLE_ENTITY", {
                code: SIGN_UP_NOT_ALLOWED,
                message: "Sign-up is by invitation only",
              });
            }
            // The lock's connection failed during the check, so another sign-up may have passed it
            // too. Refuse rather than risk a second first account.
            if (!scope.lock.held) throw new Error("lost the sign-up lock");
            return { data: { ...user, email } };
          },
          // Where the sign-up came from (users.signup_source): the UTM parameters the web app's
          // sign-up page put in a short-lived cookie, which rides along on a password sign-up's
          // request and on Google's or Microsoft's callback alike. Written once the account
          // exists; a failed write is logged and never fails the sign-up.
          after: async (user, context) => {
            callback.signedUp();
            // The first account spends the setup code: it stops working once anyone has an
            // account anyway, so a failed delete only leaves a dead row for the next start.
            if (defaultPolicy) {
              try {
                await clearSetupCode(pool);
              } catch (error) {
                console.warn(
                  "setup code not cleared:",
                  error instanceof Error ? error.name : "unknown",
                );
              }
            }
            const source = signupSourceFromCookieHeader(context?.headers?.get("cookie"));
            if (!source) return;
            try {
              await recordSignupSource(pool, user.id, source);
            } catch (error) {
              console.warn(
                "sign-up source not recorded:",
                error instanceof Error ? error.name : "unknown",
              );
            }
            // Spent: a second account made in this browser later starts without it.
            try {
              context?.setCookie(SIGNUP_SOURCE_COOKIE, "", { path: "/", maxAge: 0 });
            } catch {
              // No response to set it on (a call without one): it expires on its own.
            }
          },
        },
      },
    },
  });

  // Every request runs with somewhere to note what a provider's callback learns (callback.ts).
  const handle = auth.handler;
  auth.handler = (request) => callback.run(() => handle(request));

  const hash = async (password: string) => (await auth.$context).password.hash(password);
  const resets = passwordResets({ ...deps, hash });
  const ways = waysToSignIn({
    ...deps,
    hash,
    verify: async (input) => (await auth.$context).password.verify(input),
    async renew(userId, startedAt, headers) {
      const made = await renewing.run(true, () => startSession(auth.api, userId, headers));
      if (!made) return null;
      await deps.db
        .update(sessions)
        .set({ createdAt: startedAt })
        .where(eq(sessions.token, made.token));
      return made.token;
    },
    offered: (
      [
        ["google", google],
        ["microsoft", microsoft],
      ] as const
    ).flatMap(([way, app]) => (app ? [way] : [])),
    mustConfirm: verification !== undefined,
    async session(headers) {
      const found = await auth.api.getSession({ headers });
      // One someone else started as them isn't theirs to change anything with.
      if (!found || (found.session as { impersonatedBy?: unknown }).impersonatedBy) return null;
      const { id, userId, createdAt } = found.session;
      return { id, userId, createdAt: new Date(createdAt) };
    },
    link: (body, headers) => auth.api.linkSocialAccount({ body, headers }),
  });
  const confirm = confirmations({
    ...deps,
    secret: config.secret,
    verify: async (input) => (await auth.$context).password.verify(input),
  });
  const held = heldSignIns({
    ...deps,
    password: async () => (await auth.$context).password,
    mustConfirm: verification !== undefined,
    maySignUp: (email) => allowSocialSignUp({ email, emailVerified: true }, pool),
    signUp: async (person, headers) =>
      (await provenSignUp.run(true, () => register(auth.api, person, headers)))?.userId ?? null,
    async startSession(userId, way, headers) {
      const made = await startSession(auth.api, userId, headers);
      if (!made) return false;
      const [still] = await deps.db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.providerId, way.provider),
            eq(accounts.accountId, way.accountId),
          ),
        );
      if (still) return true;
      await deps.db.delete(sessions).where(eq(sessions.token, made.token));
      return false;
    },
  });

  /**
   * A fresh verification link for an account that hasn't confirmed its address, the same link
   * signing in would mail, with where it lands after (`callbackURL`, a path on `baseURL`). Null
   * when verification is off, or the account doesn't exist or has confirmed already. It mails
   * nothing: the caller sends it, within its own limits.
   */
  async function verificationLink(
    userId: string,
    callbackURL = "/",
  ): Promise<{ email: string; name: string; url: string } | null> {
    if (!verification || !UUID.test(userId)) return null;
    const { rows } = await pool.query<{ email: string; name: string | null }>(
      "select email, name from users where id = $1::uuid and not email_verified",
      [userId],
    );
    const user = rows[0];
    if (!user) return null;
    // As Better Auth's own sendVerificationEmailFn builds it, so its verify-email route takes it.
    const token = await createEmailVerificationToken(
      config.secret,
      user.email,
      undefined,
      verification.expiresIn ?? VERIFICATION_LINK_SECONDS,
      { userId },
    );
    const url = verification.page
      ? confirmationUrl(`${base}${verification.page}`, token, callbackURL)
      : `${base}/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent(callbackURL)}`;
    return { email: user.email, name: user.name ?? "", url };
  }

  /**
   * Whether the sign-up page should ask for the setup code: the core's policy applies and the
   * install has no users yet.
   */
  async function setupCodeRequired(): Promise<boolean> {
    return defaultPolicy && (await onlyFirstUser("", pool));
  }

  /**
   * A fresh setup code for the first account, replacing any earlier one, while the core's policy
   * applies and the install has no users; null otherwise. The caller shows it to the operator
   * (the web app prints it to its log at startup) and keeps it nowhere else.
   */
  async function newSetupCode(): Promise<string | null> {
    return defaultPolicy ? issueSetupCode(pool) : null;
  }

  /**
   * Makes a password account: signed in, unless verification is on (then a link is mailed). The
   * sign-up rule is asked first, before Better Auth looks the address up. Better Auth checks for
   * an existing account before the user-create hook runs, so asking only there would refuse a new
   * address with one answer and turn a taken one away with another ("already exists" without
   * verification, a made-up success with it), telling anyone who has an account. Asked here,
   * everyone the rule refuses gets the same error, account or not, and only someone it lets in (the
   * first person with the setup code, or an invitation link's holder) reaches Better Auth, which
   * may then say the address has an account: they hold a secret for that address. A refusal costs a
   * query or two and never hashes the password, the same whether the address has an account or
   * not; only a sign-up the rule allows hashes it. The hook asks again under the sign-up lock.
   */
  async function signUpWithPassword(
    body: { name: string; email: string; password: string; callbackURL?: string },
    headers: Headers,
    ctx: SignUpContext = {},
  ) {
    if (!(await allowSignUp(body.email.trim().toLowerCase(), pool, ctx))) {
      throw new APIError("FORBIDDEN", {
        code: SIGN_UP_NOT_ALLOWED,
        message: "Sign-up is by invitation only",
      });
    }
    return serializeSignUp(() => auth.api.signUpEmail({ body, headers }), ctx);
  }

  return {
    auth,
    /** Google and Microsoft sign-ins waiting for a password or proof of the address (ADR 0065). */
    held,
    /** Links that set a new password (ADR 0065). */
    resets,
    /** Links that confirm a new account's address (ADR 0065). */
    confirm,
    /** The ways the signed-in person has in, and changing them (ADR 0065). */
    ways,
    /** Puts a rule about a provider's sign-ups the question, for an address its provider vouches for. */
    ask: (rule: NonNullable<AuthConfig["allowSocialSignUp"]>, email: string) =>
      rule({ email, emailVerified: true }, pool),
    serializeSignUp,
    signUpWithPassword,
    verificationLink,
    setupCodeRequired,
    newSetupCode,
    close: async () => {
      await Promise.all([pool.end(), signUpLock.close()]);
    },
  };
}

export type Auth = ReturnType<typeof createAuth>["auth"];
