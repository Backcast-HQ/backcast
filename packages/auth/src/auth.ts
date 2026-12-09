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
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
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
      user: {
        create: {
          before: async (user) => {
            const scope = signUpScope.getStore();
            if (!scope) {
              // A programming error, not a refusal: call auth.api.signUpEmail through serializeSignUp.
              throw new Error("sign-up must run inside serializeSignUp");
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
