import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError } from "better-auth/api";
import { AsyncLocalStorage } from "node:async_hooks";
import { advisoryLock, hashInvitationToken, SIGN_UP_LOCK_KEY, type HeldLock } from "@backcast/db";
import pg from "pg";

export interface AuthConfig {
  /** Postgres URL for backcast_system: sign-in happens before a workspace is chosen, outside RLS. */
  systemDatabaseUrl: string;
  /** Signs session cookies. At least 32 characters. */
  secret: string;
  /** Public URL of the web app, e.g. https://backcast.example.com. */
  baseURL: string;
  /**
   * Whether this email may create an account. The default lets in the first person, who sets up
   * the install, and after them only someone holding an open invitation's link for that address.
   */
  allowSignUp?: (email: string, db: pg.Pool, ctx: SignUpContext) => Promise<boolean>;
  /**
   * Whether Google or Microsoft may create an account for this address. The default,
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
}

/** What a sign-up brings with it besides the email: the invitation link's token, if any. */
export interface SignUpContext {
  invitationToken?: string;
}

export async function onlyFirstUser(_email: string, db: pg.Pool): Promise<boolean> {
  const { rows } = await db.query<{ any: boolean }>("select exists (select 1 from users) as any");
  return !rows[0]?.any;
}

/**
 * Whether Microsoft vouches for the email on a sign-in. Its `email` claim alone proves nothing: a
 * work or school tenant's admin can set any address, and Microsoft documents the claim as
 * unverified. So it counts only when the token says so, in `email_verified` or in the optional
 * `verified_primary_email` and `verified_secondary_email` claims. Unvouched, it can sign in to an
 * account it's already linked to, but never link itself to another or make a new one.
 */
export function microsoftEmailVerified(profile: Record<string, unknown>): boolean {
  const email = typeof profile.email === "string" ? profile.email.toLowerCase() : "";
  if (!email) return false;
  // An explicit claim decides, either way.
  if (profile.email_verified !== undefined) {
    return profile.email_verified === true || profile.email_verified === "true";
  }
  const listed = (claim: unknown) =>
    Array.isArray(claim) && claim.some((e) => typeof e === "string" && e.toLowerCase() === email);
  return listed(profile.verified_primary_email) || listed(profile.verified_secondary_email);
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
 * The first person, or someone with the link of an open invitation for this address. Knowing that
 * an address was invited isn't enough: the link's token must match, so nobody can claim an invited
 * address without the link.
 */
export async function firstOrInvited(
  email: string,
  db: pg.Pool,
  ctx: SignUpContext = {},
): Promise<boolean> {
  if (await onlyFirstUser(email, db)) return true;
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
 * Routes that check a password over HTTP. IP tracking is off, so Better Auth's own rate limiter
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
] as const;

export function createAuth(config: AuthConfig) {
  if (config.secret.length < 32) throw new Error("the auth secret must be at least 32 characters");
  const pool = new pg.Pool({ connectionString: config.systemDatabaseUrl, max: 5 });
  const allowSignUp = config.allowSignUp ?? firstOrInvited;
  const allowSocialSignUp =
    config.allowSocialSignUp ??
    (config.allowSignUp === undefined ? socialSignUpAllowed : async () => false);
  const { google, microsoft } = config.socialProviders ?? {};
  // allowSignUp and Better Auth's insert of the user are separate statements, so two sign-ups at
  // once could both pass the check (two first users). Every sign-up holds one advisory lock from
  // just before the check until the sign-up is done. The user-create hook takes it (after the
  // password is hashed, so the slow part runs outside it); serializeSignUp releases it.
  const signUpLock = advisoryLock(config.systemDatabaseUrl, SIGN_UP_LOCK_KEY);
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

  const auth = betterAuth({
    appName: "Backcast",
    baseURL: config.baseURL,
    secret: config.secret,
    database: pool,
    telemetry: { enabled: false },
    disabledPaths: [...DISABLED_PATHS],
    plugins: config.plugins ?? [],
    socialProviders: {
      ...(google ? { google: { ...google, prompt: "select_account" as const } } : {}),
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
              mapProfileToUser: (profile: Record<string, unknown>) => ({
                emailVerified: microsoftEmailVerified(profile),
              }),
            },
          }
        : {}),
    },
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
    // A sign-in that fails before Backcast knows where to return to (lost or stale state) lands on
    // the sign-in page, which says what happened, not on Better Auth's own error page.
    onAPIError: { errorURL: `${config.baseURL.replace(/\/$/, "")}/sign-in` },
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { disableIpTracking: true },
      useSecureCookies: config.baseURL.startsWith("https://"),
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
      // Linking stays Better Auth's default: a provider joins an existing account only when both
      // the provider and the account vouch for the address. A password account never does
      // (Backcast sends no email), so whoever made it may not own the address, and joining it
      // would hand them the provider's sign-in. People with a password keep using it.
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
      account: {
        // Sign-in reads the ID token once, at the callback; nothing needs it after.
        create: { before: async (account) => ({ data: { ...account, idToken: null } }) },
        update: {
          before: async (account) =>
            "idToken" in account ? { data: { ...account, idToken: null } } : { data: account },
        },
      },
      user: {
        create: {
          before: async (user, context) => {
            const scope = signUpScope.getStore();
            if (!scope) {
              // Not a password sign-up, so a Google or Microsoft one: by default only for an
              // invited address the provider vouches for. It's never the first account, so it
              // needs no lock.
              // The OAuth callback, or an ID token posted to sign-in: both are the provider's word.
              const path = context?.path ?? "";
              const social = path.startsWith("/callback/") || path === "/sign-in/social";
              if (!social) throw new Error("sign-up must run inside serializeSignUp");
              const email = user.email.toLowerCase();
              if (!(await allowSocialSignUp({ email, emailVerified: user.emailVerified }, pool))) {
                // false, not an error: Better Auth then sends them back to sign-in with
                // ?error=unable_to_create_user, which the page explains.
                return false;
              }
              return { data: { ...user, email } };
            }
            scope.lock ??= await signUpLock.acquire();
            const email = user.email.toLowerCase();
            if (!(await allowSignUp(email, pool, scope.ctx))) {
              throw new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" });
            }
            // The lock's connection failed during the check, so another sign-up may have passed it
            // too. Refuse rather than risk a second first account.
            if (!scope.lock.held) throw new Error("lost the sign-up lock");
            return { data: { ...user, email } };
          },
        },
      },
    },
  });

  return {
    auth,
    serializeSignUp,
    close: async () => {
      await Promise.all([pool.end(), signUpLock.close()]);
    },
  };
}

export type Auth = ReturnType<typeof createAuth>["auth"];
