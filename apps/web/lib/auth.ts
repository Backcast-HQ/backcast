import { createAuth, type Auth } from "@backcast/auth";
import { nextCookies } from "better-auth/next-js";

let instance: ReturnType<typeof createAuth> | undefined;

function created(): ReturnType<typeof createAuth> {
  if (instance) return instance;
  const systemDatabaseUrl = process.env.DATABASE_SYSTEM_URL;
  const secret = process.env.BACKCAST_AUTH_SECRET;
  const baseURL = process.env.BACKCAST_BASE_URL;
  if (!systemDatabaseUrl || !secret || !baseURL) {
    throw new Error("DATABASE_SYSTEM_URL, BACKCAST_AUTH_SECRET and BACKCAST_BASE_URL must be set");
  }
  // nextCookies lets server actions (the sign-in forms) set the session cookie.
  instance = createAuth({ systemDatabaseUrl, secret, baseURL, plugins: [nextCookies()] });
  return instance;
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
