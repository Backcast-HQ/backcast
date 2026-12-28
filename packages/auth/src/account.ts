// What every change to how someone signs in shares (ADR 0065): the transaction it runs in, who is
// told, and the session it may start. Better Auth makes the session and the cookie, in an endpoint
// with no address, so nothing outside this process can call it.
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import {
  accountWorkspaces,
  retryDeadlock,
  type AccountLog,
  type LockedAccount,
  type Revoked,
  type ScopedTx,
  type SocialWay,
} from "@backcast/db";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";

/** Better Auth's name for a password among someone's ways in (`accounts.provider_id`). */
export const PASSWORD = "credential";

/** The ways in a person can have. A new one belongs here, or "never the last one" goes wrong. */
export type SignInWay = "password" | SocialWay;

/** How long a password may be. */
export const PASSWORD_LENGTH = { min: 12, max: 128 } as const;
export type PasswordProblem = "too_short" | "too_long";

/** What's wrong with a new password, or null. */
export function passwordProblem(password: string): PasswordProblem | null {
  if (password.length < PASSWORD_LENGTH.min) return "too_short";
  return password.length > PASSWORD_LENGTH.max ? "too_long" : null;
}

/** A change to how someone signs in, once it's saved: for telling them by email. */
export interface AccountChange {
  type: "way_added" | "way_removed" | "password_changed" | "password_reset" | "taken_over";
  way: SignInWay;
  user: { id: string; email: string; name: string | null };
  /** What a takeover revoked. */
  revoked?: Revoked;
  /** Ways in that went with the old password, since their provider never vouched for the address. */
  removed?: SocialWay[];
  headers: Headers | null;
}

/**
 * Whether proving the address takes an account over: nobody ever showed whose the address is, and
 * somebody made the account. An identity provider makes them with no way in (ADR 0064), so nobody has
 * been in one of those to turn out, until it has a way in.
 */
export const takesOver = (a: { confirmed: boolean; madeByProvider: boolean }, ways: number) =>
  !a.confirmed && (ways > 0 || !a.madeByProvider);

/** The rest of createAuth, as these modules need it. */
export interface AccountDeps {
  db: NodePgDatabase;
  /**
   * Runs the change, with the account's audit logs asked for first: never inside the transaction. `fn`
   * may run twice, so it does nothing but what the transaction undoes.
   */
  change<T>(
    userId: string | null,
    headers: Headers | null,
    fn: (tx: ScopedTx, log: AccountLog) => Promise<T>,
  ): Promise<T>;
  /** Tells whoever listens. Never throws. */
  tell(change: Omit<AccountChange, "user"> & { user: LockedAccount }): void;
}

export interface AccountHooks {
  /**
   * Which of a person's workspaces keep an audit log (ADR 0061), and where the request came from.
   * Unset, nothing is logged.
   */
  accountLog?: (
    workspaces: { id: string; slug: string }[],
    headers: Headers | null,
  ) => Promise<AccountLog>;
  /** Told of each change once it's saved. It must return at once and never throw. */
  onAccountChange?: (change: AccountChange) => void;
}

const QUIET: AccountLog = { on: new Set(), client: { ip: null, userAgent: null } };

export function accountDeps(pool: pg.Pool, hooks: AccountHooks): AccountDeps {
  const db = drizzle(pool);
  return {
    db,
    async change(userId, headers, fn) {
      const log =
        hooks.accountLog && userId
          ? await hooks.accountLog(await accountWorkspaces(db, userId), headers)
          : QUIET;
      // An identity provider's sign-in holds the session and then the account (sso-sign-in.ts), and a
      // change the other way round. Postgres ends one of the two, and it may be this.
      return retryDeadlock(() => db.transaction((tx) => fn(tx, log)));
    },
    tell({ user: { id, email, name }, ...change }) {
      try {
        hooks.onAccountChange?.({ ...change, user: { id, email, name } });
      } catch (error) {
        console.warn("account change not told:", error instanceof Error ? error.name : "unknown");
      }
    },
  };
}

/** Someone whose address is proven, and the provider that will be their way in. */
export interface NewPerson {
  email: string;
  name: string;
  providerId: string;
}

/**
 * Better Auth's own session and cookie for a person this package has just checked. The endpoint has
 * no path, so it has no address: only `auth.api`, in this process, reaches it.
 */
export const sessionStarter = {
  id: "backcast-session",
  endpoints: {
    startSession: createAuthEndpoint(
      { method: "POST", metadata: { SERVER_ONLY: true } },
      async (ctx) => {
        const { userId } = ctx.body as unknown as { userId: string };
        const user = await ctx.context.internalAdapter.findUserById(userId);
        if (!user) return null;
        const session = await ctx.context.internalAdapter.createSession(userId);
        await setSessionCookie(ctx, { session, user });
        return { token: session.token };
      },
    ),
    /** Makes an account for an address its owner has just proven. Null when the rules refuse it. */
    register: createAuthEndpoint(
      { method: "POST", metadata: { SERVER_ONLY: true } },
      async (ctx) => {
        const { email, name, providerId } = ctx.body as unknown as NewPerson;
        const user = { email, name, emailVerified: true };
        const source = { method: "oauth" as const, oauth: { providerId } };
        const made = (await ctx.context.internalAdapter.createUser(user, source)) as {
          id: string;
        } | null;
        return made && { userId: made.id };
      },
    ),
  },
};

/** Makes an account through Better Auth and its hooks. Null when the rules refuse it. */
export function register(
  api: object,
  body: NewPerson,
  headers: Headers,
): Promise<{ userId: string } | null> {
  const { register: make } = api as unknown as typeof sessionStarter.endpoints;
  return make({ body, headers } as unknown as Parameters<typeof make>[0]);
}

/** Signs a person in. Null when the account is gone. The caller has checked who they are. */
export function startSession(
  api: object,
  userId: string,
  headers: Headers,
): Promise<{ token: string } | null> {
  // Plugins given to createAuth as a list lose their endpoints' types.
  const { startSession: start } = api as unknown as typeof sessionStarter.endpoints;
  return start({ body: { userId }, headers } as unknown as Parameters<typeof start>[0]);
}
